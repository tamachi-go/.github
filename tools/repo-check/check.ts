// Usage: node check.ts
//
// 今いるリポジトリに、JavaScript の混入、lint・formatter の入れ忘れ、GitHub Actions の英語でない名前がないかを見る (docs/repo-check.md)
// 終了コードは、指摘があれば 1、検査できなければ 2

import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import {
  calledCommands,
  parseJson,
  readMakefile,
  readMiseToml,
  readPackageJson,
  readYaml,
  toMap,
  type Runners,
} from './commands.ts'
import { classify, isWorkflow, type Tool, tools } from './languages.ts'

const configPath = '.github/repo-check.json'

// target は例外に書く名前。ないものは例外にできない
type Finding = { target?: string; message: string }

function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 2 ** 30 })
}

// シンボリックリンクとサブモジュールを除く
function trackedFiles(): string[] {
  const entries = git('ls-files', '-z', '--stage').split('\0')
  const files = entries.filter(entry => entry.startsWith('100'))
  return [...new Set(files.map(entry => entry.slice(entry.indexOf('\t') + 1)))]
}

const allow = (target: string) => `${configPath} に "${target}": "理由" を足します`

function fileFindings(files: string[]): Finding[] {
  return files.flatMap(path => {
    const kind = classify(path)
    if (kind === 'javascript')
      return [
        {
          target: path,
          message: `${path}: JavaScript は置けません。TypeScript で書き直してください。ブラウザがそのまま読むファイルなどを例外にするときは、${allow(path)}`,
        },
      ]
    if (kind === 'unknown')
      return [
        {
          target: path,
          message: `${path}: 検査の要否が決まっていない種類のファイルです。tamachi-go/.github の tools/repo-check/languages.ts の表に足してください。表に足したタグを待たずに例外にするときは、${allow(path)}`,
        },
      ]
    return []
  })
}

function toolFindings(files: string[], read: (path: string) => string): Finding[] {
  // 値は、その道具が要る言語と、その言語の最初のファイル
  const needed = new Map<Tool, Map<string, string>>()
  for (const path of files) {
    const language = classify(path)
    if (typeof language === 'string') continue
    for (const tool of language.tools) {
      const examples = needed.get(tool) ?? new Map<string, string>()
      if (!examples.has(language.name)) examples.set(language.name, path)
      needed.set(tool, examples)
    }
  }

  const runners: Runners = {
    make: readMakefile(read('Makefile')),
    script: readPackageJson('package.json', read('package.json')),
    task: readMiseToml(read('mise.toml')),
  }
  const called = (path: string) => {
    const entries = readYaml(read(path))
    const matrix = entries
      .filter(({ key }) => key === 'matrix')
      .flatMap(({ body }) => body.replace(/#.*/g, '').match(/[\w:./-]+/g) ?? [])
    return entries
      .filter(({ key }) => key === 'run')
      .flatMap(({ value }) => calledCommands(value, runners, matrix))
  }
  const places = [
    {
      id: 'ci',
      from: 'CI から',
      file: '.github/workflows',
      commands: files.filter(isWorkflow).flatMap(called),
    },
    { id: 'hook', from: 'フックから', file: 'lefthook.yml', commands: called('lefthook.yml') },
  ]

  // golangci-lint の run と fmt は、設定で有効にした formatter だけを動かす
  const golangci = readYaml(read('.golangci.yml') || read('.golangci.yaml'))
  const formatters = readYaml(golangci.find(({ key }) => key === 'formatters')?.body ?? '')
  const enabled = formatters.find(({ key }) => key === 'enable')
  const formatsGo = /^[^#\n]*gofmt/m.test(`${enabled?.value}\n${enabled?.body}`)

  return [...needed].flatMap(([tool, examples]) => {
    const pattern =
      tool === 'gofmt' && formatsGo
        ? `${tools.gofmt}|golangci-lint(?: .+)? (?:run|fmt)`
        : tools[tool]
    const regexp = new RegExp(`^(?:${pattern})(?: |$)`)
    return places
      .filter(({ commands }) => !commands.some(command => regexp.test(command)))
      .map(({ id, from, file }) => {
        const target = `${tool}@${id}`
        const needs = [...examples].map(([language, path]) => `${language} (${path} など)`)
        return {
          target,
          message: `${tool}: ${from}呼ばれていません。${needs.join('・')} の検査に要るので、${file} の run: で実行してください。make・pnpm run・mise run 経由でもかまいません。例外にするときは、${allow(target)}`,
        }
      })
  })
}

function nameFindings(files: string[], read: (path: string) => string): Finding[] {
  return files.filter(isWorkflow).flatMap(path =>
    readYaml(read(path))
      .filter(({ key, value }) => /^(?:run-)?name$/.test(key) && /\P{ASCII}/u.test(value))
      .map(({ key, value, line }) => ({
        message: `${path}:${line}: ${key} は GitHub Actions の画面に出るので、英語にしてください: ${value}`,
      })),
  )
}

function applyExceptions(findings: Finding[], config: string): Finding[] {
  const reasons = toMap(
    parseJson(configPath, config),
    `${configPath} は {"対象": "理由"} の形で書いてください`,
  )
  const targets = new Set(findings.map(({ target }) => target))
  return [
    ...findings.filter(({ target }) => target === undefined || !reasons.has(target)),
    ...[...reasons].flatMap(([target, reason]) => {
      if (!targets.has(target))
        return [
          { message: `${configPath}: "${target}" は、もう当てはまらない例外です。消してください` },
        ]
      if (typeof reason !== 'string' || reason.trim() === '')
        return [{ message: `${configPath}: "${target}" に、例外にする理由を書いてください` }]
      return []
    }),
  ]
}

// ファイル名の改行などで、指摘の行が割れないようにする
function print(message: string): void {
  console.log(
    message.replace(
      /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu,
      char => `\\u{${char.codePointAt(0)?.toString(16)}}`,
    ),
  )
}

function main(): number {
  process.chdir(git('rev-parse', '--show-toplevel').replace(/\n$/, ''))
  const files = trackedFiles()
  // checkout を忘れたときなどに、何も見ないまま成功させない
  if (files.length === 0) throw new Error('追跡しているファイルがありません')
  const read = (path: string) =>
    files.includes(path) && existsSync(path) ? readFileSync(path, 'utf8') : ''
  const findings = applyExceptions(
    [...fileFindings(files), ...toolFindings(files, read), ...nameFindings(files, read)],
    read(configPath),
  )
  for (const { message } of findings) print(message)
  print(`repo-check: ${files.length} ファイルを検査し、指摘は ${findings.length} 件です`)
  if (findings.length > 0)
    print('repo-check: 詳しくは https://github.com/tamachi-go/.github/blob/main/docs/repo-check.md')
  return findings.length > 0 ? 1 : 0
}

// 指摘に入るファイル名などを、GitHub Actions に命令として読ませない
const token = process.env.GITHUB_ACTIONS ? randomUUID() : undefined
if (token) console.log(`::stop-commands::${token}`)
try {
  process.exitCode = main()
} catch (error) {
  print(`repo-check: 検査できません: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 2
}
if (token) console.log(`::${token}::`)
