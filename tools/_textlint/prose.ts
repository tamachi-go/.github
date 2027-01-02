// Usage: node prose.ts <node_modules のあるディレクトリ> [--staged | --all]
//
// 今いるリポジトリの Markdown を textlint で検査する。run.sh が呼ぶ
// 終了コードは、指摘があれば 100、検査できなければそれ以外の 0 でない値。run.sh が 1 と 2 に直す
// 1 を使わないのは、Node.js がこのファイルを実行できないときも 1 で終わり、指摘と区別できないため

import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { addedFindings, type ChangedRange, changedRanges, touches } from './lines.ts'
import { createProseLinter, type Finding, type ProseLinter } from './lint.ts'

class ProseError extends Error {}

// 変更前に通常のファイルがなければ、readBefore は undefined
type Changes = { ranges: ChangedRange[]; readBefore: (() => Buffer) | undefined }
// changes は比べるコミットごとの変更。空ならファイル全体を検査する
type Target = { path: string; read: () => Buffer; changes: Changes[] }

function git(...args: string[]): Buffer {
  return execFileSync('git', args, { maxBuffer: 2 ** 30, stdio: ['ignore', 'pipe', 'inherit'] })
}

function tryGit(...args: string[]): string | undefined {
  try {
    return execFileSync('git', args, { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    return undefined
  }
}

// フックから受け継いだ GIT_DIR などは別のリポジトリを指すことがあるので外す
// git commit -a や git commit <file> は GIT_INDEX_FILE の一時的な index をコミットするので、このリポジトリのものなら残す
function enterRepository(staged: boolean): void {
  const index = process.env.GIT_INDEX_FILE && resolve(process.env.GIT_INDEX_FILE)
  for (const name of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_PREFIX',
  ]) {
    delete process.env[name]
  }
  process.env.GIT_LITERAL_PATHSPECS = '1'
  process.chdir(git('rev-parse', '--show-toplevel').toString().replace(/\n$/, ''))
  if (staged && index) {
    const gitDir = realpathSync(
      git('rev-parse', '--absolute-git-dir').toString().replace(/\n$/, ''),
    )
    if (realpathSync(dirname(index)) === gitDir)
      process.env.GIT_INDEX_FILE = join(gitDir, basename(index))
  }
}

function splitNul(output: Buffer): string[] {
  const names = output.toString().split('\0').slice(0, -1)
  const broken = names.find(name => name.includes('\ufffd'))
  if (broken !== undefined)
    throw new ProseError(`ファイル名が UTF-8 ではないので検査できません: ${broken}`)
  return names
}

function mergeBase(): string {
  const candidates = process.env.PROSE_BASE ? [process.env.PROSE_BASE] : ['origin/main', 'main']
  const base = candidates.find(rev =>
    tryGit('rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`),
  )
  if (!base) {
    throw new ProseError(
      `比べるコミット (${candidates.join('・')}) がありません。git fetch するか、PROSE_BASE で指定してください`,
    )
  }
  const commit = tryGit('merge-base', base, 'HEAD')
  if (!commit) {
    throw new ProseError(
      `${base} と HEAD の merge-base がありません。浅い clone なら git fetch --unshallow してください`,
    )
  }
  return commit
}

const isMarkdown = (path: string) => /\.md$/i.test(path)
const isRegular = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false
const readWorktree = (path: string) => readFileSync(path)

// BOM は decode が除く。UTF-16 の文字は UTF-8 としても読めることがあるので、改行などに含まれる NUL でも見分ける
function decode(bytes: Buffer): string | undefined {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text.includes('\0') ? undefined : text
  } catch {
    return undefined
  }
}

// 利用者の diff.* の設定で出力が変わらないよう、結果に響くものは引数で決める
function changedFiles(target: string[], read: (path: string) => Buffer): Target[] {
  const options = ['--no-ext-diff', '--no-textconv', '--no-color', '--find-renames']
  const fields = splitNul(git('diff', ...options, '--raw', '--no-abbrev', '-z', ...target))
  const files: Target[] = []
  for (let entry = fields.shift(); entry !== undefined; entry = fields.shift()) {
    const [modeBefore = '', mode = '', blobBefore = '', , status = ''] = entry.split(' ')
    const paths = fields.splice(0, /^[RC]/.test(status) ? 2 : 1)
    const path = paths.at(-1)
    if (!mode || !status || path === undefined)
      throw new Error(`git diff --raw の出力を読めません: ${entry}`)
    if (!isMarkdown(path)) continue
    if (status === 'U') throw new ProseError(`マージの衝突が残っているので検査できません: ${path}`)
    // 削除とシンボリックリンクなどを除く
    if (!mode.startsWith('100')) continue
    // Markdown でなかったファイルは検査していないので、改名元を変更前とみなさない
    if (!paths.every(isMarkdown)) {
      files.push({ path, read: () => read(path), changes: [] })
      continue
    }
    const patch = git(
      'diff',
      ...options,
      '--text',
      '--unified=0',
      '--inter-hunk-context=0',
      ...target,
      '--',
      ...paths,
    )
    const readBefore = modeBefore.startsWith(':100')
      ? () => git('cat-file', 'blob', blobBefore)
      : undefined
    files.push({
      path,
      read: () => read(path),
      changes: [{ ranges: changedRanges(patch.toString()), readBefore }],
    })
  }
  return files
}

// git rev-parse MERGE_HEAD は 1 行目しか返さないので、複数のブランチを取り込むマージのためにファイルを読む
function mergeHeads(): string[] {
  const path = git('rev-parse', '--git-path', 'MERGE_HEAD').toString().replace(/\n$/, '')
  if (!lstatSync(path, { throwIfNoEntry: false })) return []
  const commits = readFileSync(path, 'utf8').replace(/\n$/, '').split('\n')
  if (!commits.every(commit => /^[0-9a-f]{40,64}$/.test(commit)))
    throw new ProseError(`取り込むコミットを読めないので検査できません: ${path}`)
  return commits
}

// どれかのコミットと同じ内容のファイルは、そのコミットから来たものなので除く
function changedFromAll(perCommit: Target[][]): Target[] {
  return perCommit.reduce((files, others) =>
    files.flatMap(file => {
      const other = others.find(({ path }) => path === file.path)
      return other ? [{ ...file, changes: [...file.changes, ...other.changes] }] : []
    }),
  )
}

function filesToCheck(mode: string | undefined): Target[] {
  const whole = (path: string): Target => ({
    path,
    read: () => readWorktree(path),
    changes: [],
  })
  switch (mode) {
    case '--all':
      return splitNul(git('ls-files', '-z'))
        .filter(path => isMarkdown(path) && isRegular(path))
        .map(whole)
    case '--staged':
      // コミットを省くと HEAD と比べる。最初のコミットの前で HEAD がなくてもよい
      return changedFromAll(
        [[], ...mergeHeads().map(commit => [commit])].map(commit =>
          changedFiles(['--cached', ...commit], path => git('cat-file', 'blob', `:0:${path}`)),
        ),
      )
    default: {
      const untracked = splitNul(git('ls-files', '-z', '--others', '--exclude-standard'))
      return [
        ...changedFiles([mergeBase()], readWorktree),
        ...untracked.filter(path => isMarkdown(path) && isRegular(path)).map(whole),
      ]
    }
  }
}

const shortEscapes: Partial<Record<string, string>> = { '\n': '\\n', '\r': '\\r', '\t': '\\t' }

// 改行で指摘の行が割れたり、ESC や文字の向きを変える文字で端末の表示が変わったりしないようにする
function escapeControls(text: string): string {
  return text.replace(
    /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu,
    char => shortEscapes[char] ?? `\\u{${char.codePointAt(0)?.toString(16)}}`,
  )
}

async function check({ path, read, changes }: Target, lint: ProseLinter): Promise<Finding[]> {
  const text = decode(read())
  if (text === undefined)
    throw new ProseError(`UTF-8 のテキストとして読めないので検査できません: ${path}`)
  const findings = await lint(text)
  let added = findings
  for (const { ranges, readBefore } of changes) {
    added = added.filter(({ sentence }) => touches(sentence.lines, ranges))
    if (added.length === 0) break
    // 文字コードを UTF-8 に直す変更もあるので、変更前が UTF-8 でなくてもエラーにせず、変わった行の指摘をすべて出す
    const before = readBefore && decode(readBefore())
    if (before === undefined) continue
    const missing = new Set(addedFindings(findings, await lint(before), ranges))
    added = added.filter(finding => missing.has(finding))
  }
  return added
}

async function main([modulesDir, ...args]: string[]): Promise<number> {
  if (modulesDir === undefined)
    throw new ProseError('node_modules のあるディレクトリを指定してください')
  const [mode] = args
  if (args.length > 1 || (mode !== undefined && !['--staged', '--all'].includes(mode))) {
    throw new ProseError(`引数は --staged か --all のどちらか 1 つです: ${args.join(' ')}`)
  }
  enterRepository(mode === '--staged')
  const files = filesToCheck(mode).filter(({ changes }) =>
    changes.every(({ ranges }) => ranges.length > 0),
  )
  let lint: ProseLinter | undefined
  let count = 0
  for (const file of files) {
    lint ??= createProseLinter(modulesDir)
    for (const finding of await check(file, lint)) {
      count++
      const lines =
        finding.first === finding.last ? finding.first : `${finding.first}-${finding.last}`
      console.log(escapeControls(`${file.path}:${lines}: ${finding.message} (${finding.ruleId})`))
    }
  }
  // Markdown を変えずに PROSE_SHA だけを上げる PR でも、壊れた辞書やルールで成功させない。--staged では、コミットを遅くしないよう省く
  if (!lint && mode !== '--staged') await createProseLinter(modulesDir)('検査できるかを確認する。')
  console.log(`prose: ${files.length} ファイルを検査し、指摘は ${count} 件です`)
  if (count > 0)
    console.log(
      'prose: 直し方と、誤検知したときの対処は https://github.com/tamachi-go/.github/blob/main/docs/textlint.md',
    )
  return count > 0 ? 100 : 0
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof ProseError ? `prose: ${escapeControls(error.message)}` : error)
  process.exitCode = 2
}
