// Usage: node prose.mjs <node_modules のあるディレクトリ> [--staged | --all]
//
// 今いるリポジトリの Markdown を textlint で検査する。run.sh が呼ぶ
// 終了コードは、指摘があれば 1、検査できなければ 2

import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { changedRanges, touches } from './lines.mjs';
import { createProseLinter } from './lint.mjs';

class ProseError extends Error {}

function git(...args) {
  return execFileSync('git', args, { maxBuffer: 2 ** 30, stdio: ['ignore', 'pipe', 'inherit'] });
}

function tryGit(...args) {
  try {
    return execFileSync('git', args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return undefined;
  }
}

// フックから受け継いだ GIT_DIR などは別のリポジトリを指すことがあるので外す
// git commit -a や git commit <file> は GIT_INDEX_FILE の一時的な index をコミットするので、このリポジトリのものなら残す
function enterRepository(staged) {
  const index = process.env.GIT_INDEX_FILE && resolve(process.env.GIT_INDEX_FILE);
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) {
    delete process.env[name];
  }
  process.env.GIT_LITERAL_PATHSPECS = '1';
  process.chdir(git('rev-parse', '--show-toplevel').toString().replace(/\n$/, ''));
  if (staged && index) {
    const gitDir = realpathSync(git('rev-parse', '--absolute-git-dir').toString().replace(/\n$/, ''));
    if (realpathSync(dirname(index)) === gitDir) process.env.GIT_INDEX_FILE = join(gitDir, basename(index));
  }
}

function splitNul(output) {
  const names = output.toString().split('\0').slice(0, -1);
  const broken = names.find((name) => name.includes('\ufffd'));
  if (broken !== undefined) throw new ProseError(`ファイル名が UTF-8 ではないので検査できません: ${broken}`);
  return names;
}

function mergeBase() {
  const candidates = process.env.PROSE_BASE ? [process.env.PROSE_BASE] : ['origin/main', 'main'];
  const base = candidates.find((rev) => tryGit('rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`));
  if (!base) {
    throw new ProseError(`比べるコミット (${candidates.join('・')}) がありません。git fetch するか、PROSE_BASE で指定してください`);
  }
  const commit = tryGit('merge-base', base, 'HEAD');
  if (!commit) {
    throw new ProseError(`${base} と HEAD の merge-base がありません。浅い clone なら git fetch --unshallow してください`);
  }
  return commit;
}

const isMarkdown = (path) => /\.md$/i.test(path);
const isRegular = (path) => lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const readWorktree = (path) => readFileSync(path);

// BOM は decode が除く。UTF-16 の文字は UTF-8 としても読めることがあるので、改行などに含まれる NUL でも見分ける
function decode(bytes, path) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!text.includes('\0')) return text;
  } catch {}
  throw new ProseError(`UTF-8 のテキストとして読めないので検査できません: ${path}`);
}

// 利用者の diff.* の設定で出力が変わらないよう、結果に響くものは引数で決める
function changedFiles(target, read) {
  const options = ['--no-ext-diff', '--no-textconv', '--no-color', '--find-renames'];
  const fields = splitNul(git('diff', ...options, '--raw', '-z', ...target));
  const files = [];
  while (fields.length > 0) {
    const [, mode, , , status] = fields.shift().split(' ');
    const paths = fields.splice(0, /^[RC]/.test(status) ? 2 : 1);
    const path = paths.at(-1);
    if (!isMarkdown(path)) continue;
    if (status === 'U') throw new ProseError(`マージの衝突が残っているので検査できません: ${path}`);
    // 削除とシンボリックリンクなどを除く
    if (!mode.startsWith('100')) continue;
    const patch = git('diff', ...options, '--text', '--unified=0', '--inter-hunk-context=0', ...target, '--', ...paths);
    files.push({ path, read: () => read(path), ranges: changedRanges(patch.toString()) });
  }
  return files;
}

function filesToCheck(mode) {
  const whole = (path) => ({ path, read: () => readWorktree(path) });
  switch (mode) {
    case '--all':
      return splitNul(git('ls-files', '-z')).filter((path) => isMarkdown(path) && isRegular(path)).map(whole);
    case '--staged':
      return changedFiles(['--cached'], (path) => git('cat-file', 'blob', `:0:${path}`));
    default: {
      const untracked = splitNul(git('ls-files', '-z', '--others', '--exclude-standard'));
      return [
        ...changedFiles([mergeBase()], readWorktree),
        ...untracked.filter((path) => isMarkdown(path) && isRegular(path)).map(whole),
      ];
    }
  }
}

async function main([modulesDir, ...args]) {
  if (args.length > 1 || (args.length === 1 && !['--staged', '--all'].includes(args[0]))) {
    throw new ProseError(`引数は --staged か --all のどちらか 1 つです: ${args.join(' ')}`);
  }
  const mode = args[0];
  enterRepository(mode === '--staged');
  const files = filesToCheck(mode).filter(({ ranges }) => ranges === undefined || ranges.length > 0);
  const lint = files.length > 0 ? createProseLinter(modulesDir) : undefined;
  let count = 0;
  for (const { path, read, ranges } of files) {
    const text = decode(read(), path);
    for (const finding of await lint(text)) {
      if (ranges && !touches(finding.scope, ranges)) continue;
      count++;
      const lines = finding.first === finding.last ? finding.first : `${finding.first}-${finding.last}`;
      console.log(`${path}:${lines}: ${finding.message.replaceAll('\n', ' ')} (${finding.ruleId})`);
    }
  }
  console.log(`prose: ${files.length} ファイルを検査し、指摘は ${count} 件です`);
  if (count > 0) console.log('prose: 直し方と、誤検知したときの対処は https://github.com/tamachi-go/.github/blob/main/docs/textlint.md');
  return count > 0 ? 1 : 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof ProseError ? `prose: ${error.message}` : error);
  process.exitCode = 2;
}
