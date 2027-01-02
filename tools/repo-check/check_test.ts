// Usage: node --test tools/repo-check/check_test.ts

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = join(dirname(fileURLToPath(import.meta.url)), 'check.ts')
const work = mkdtempSync(join(tmpdir(), 'repo-check-'))
after(() => rmSync(work, { recursive: true, force: true }))

type Files = Record<string, string>

const env: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
}
for (const name of Object.keys(env))
  if (/^GIT_(?!CONFIG_)|^GITHUB_ACTIONS$/.test(name)) delete env[name]

function check(files: Files, extra: NodeJS.ProcessEnv = {}, links: Files = {}) {
  const root = mkdtempSync(join(work, 'repo-'))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  for (const [path, target] of Object.entries(links)) symlinkSync(target, join(root, path))
  execFileSync('git', ['init', '-q'], { cwd: root, env })
  execFileSync('git', ['add', '-A'], { cwd: root, env })
  const { status, stdout, stderr } = spawnSync(process.execPath, [script], {
    cwd: root,
    env: { ...env, ...extra },
    encoding: 'utf8',
    timeout: 10_000,
  })
  const lines = stdout.split('\n').filter(line => line && !line.startsWith('repo-check: '))
  return { status, stdout, stderr, lines }
}

// want は、指摘の行が含む文字列を、出る順に並べたもの
function table(name: string, cases: { name: string; files: Files; want: string[] }[]) {
  test(name, async t => {
    for (const { name, files, want } of cases)
      await t.test(name, () => {
        const { status, lines, stdout, stderr } = check(files)
        assert.equal(stderr, '')
        assert.equal(lines.length, want.length, stdout)
        for (const [i, text] of want.entries())
          assert.ok(lines[i]?.includes(text), `${text} がない: ${lines[i]}`)
        assert.equal(status, want.length > 0 ? 1 : 0)
      })
  })
}

const workflow = (...runs: string[]) =>
  `name: CI\njobs:\n  test:\n    steps:\n${runs.map(run => `      - run: ${run}\n`).join('')}`
const hook = (...runs: string[]) =>
  `pre-commit:\n  commands:\n${runs.map((run, i) => `    c${i}:\n      run: ${run}\n`).join('')}`

const ci = '.github/workflows/ci.yml'
// ワークフローを置くと要る actionlint も、両方から呼ぶ
const both = (...runs: string[]): Files => ({
  [ci]: workflow('actionlint', ...runs),
  'lefthook.yml': hook('actionlint', ...runs),
})

table('ファイルの種類', [
  { name: '検査が要らないもの', files: { 'README.md': '', 'a b.PNG': '', LICENSE: '' }, want: [] },
  ...['a.js', 'a.mjs', 'a.cjs', 'a.jsx', 'A.JS', 'dir/a b.js', '.github/workflows/a.js'].map(
    path => ({
      name: `JavaScript: ${path}`,
      files: { [path]: '' },
      want: [`${path}: JavaScript`],
    }),
  ),
  ...['a.ts', 'a.tsx', 'a.mts', 'a.cts'].map(path => ({
    name: `TypeScript: ${path}`,
    files: { [path]: '' },
    want: ['oxlint@ci', 'oxlint@hook', 'oxfmt@ci', 'oxfmt@hook', 'tsc@ci', 'tsc@hook'],
  })),
  ...[
    'CODEOWNERS',
    '.gitattributes',
    '.gitmodules',
    '.gitkeep',
    '.git-blame-ignore-revs',
    '.gitignore',
    '.dockerignore',
    '.npmignore',
    '.prettierignore',
    '.eslintignore',
    '.editorconfig',
    '.npmrc',
    '.shellcheckrc',
    '.tool-versions',
    '.node-version',
    '.nvmrc',
    '.python-version',
    'dir/.npmrc',
    '.env.example',
    'Makefile',
    'Dockerfile',
    'api.Dockerfile',
    'dir/api.dockerfile',
  ].map(path => ({ name: `検査が要らない: ${path}`, files: { [path]: '' }, want: [] })),
  ...[
    'a.rb',
    'bin/run',
    'npmrc',
    '.npmrc.rb',
    'run.npmrc',
    'a.js.npmrc',
    'run.gitignore',
    '.example',
    '.NPMRC',
    '.prettierignore.bak',
    'tool-versions',
    '.tool-versions/run',
    'Dockerfile.dev',
    'dir/Dockerfile.rb',
    'api-Dockerfile',
  ].map(path => ({
    name: `表にない種類: ${path}`,
    files: { [path]: '' },
    want: [`${path}: 検査の要否`],
  })),
  { name: '写したスクリプト', files: { 'tools/spell.sh': '', 'tools/prose.sh': '' }, want: [] },
  {
    name: '写したスクリプトと同じ名前の別のファイル',
    files: { 'spell.sh': '' },
    want: ['shellcheck@ci', 'shellcheck@hook', 'shfmt@ci', 'shfmt@hook'],
  },
])

const sh = { 'a b.sh': '' }
const shell = ['shellcheck a', 'shfmt -d a']

table('CI とフックの片方だけ', [
  { name: '両方', files: { ...sh, ...both(...shell) }, want: [] },
  {
    name: 'CI だけ',
    files: { ...sh, ...both(...shell), 'lefthook.yml': hook('actionlint') },
    want: ['shellcheck@hook', 'shfmt@hook'],
  },
  {
    name: 'フックだけ',
    files: { ...sh, ...both(...shell), [ci]: workflow('actionlint') },
    want: ['shellcheck@ci', 'shfmt@ci'],
  },
  {
    name: '両方ない',
    files: sh,
    want: ['シェル (a b.sh など)', 'shellcheck@hook', 'shfmt@ci', 'shfmt@hook'],
  },
])

const goFormatters = 'formatters:\n  enable:\n    - gofmt\n'
const pkg = (scripts: Files) => JSON.stringify({ scripts })

table('言語ごとの道具', [
  {
    name: 'Go: gofmt と golangci-lint',
    files: { 'a.go': '', ...both('gofmt -l .', 'golangci-lint run ./...') },
    want: [],
  },
  {
    name: 'Go: golangci-lint の formatter',
    files: { 'a.go': '', '.golangci.yml': goFormatters, ...both('golangci-lint run') },
    want: [],
  },
  {
    name: 'Go: golangci-lint の formatter が無効',
    files: {
      'a.go': '',
      '.golangci.yml': goFormatters.replace('- gofmt', '- goimports\n    # - gofmt'),
      ...both('golangci-lint run'),
    },
    want: ['gofmt@ci', 'gofmt@hook'],
  },
  {
    name: 'Go: lint をしない golangci-lint fmt',
    files: { 'a.go': '', '.golangci.yml': goFormatters, ...both('golangci-lint fmt') },
    want: ['golangci-lint@ci', 'golangci-lint@hook'],
  },
  {
    name: 'Vue: .vue を検査しない tsc',
    files: { 'a.vue': '', ...both('oxlint', 'oxfmt --check', 'tsc') },
    want: ['vue-tsc@ci', 'vue-tsc@hook'],
  },
  ...['vue-tsc --noEmit', 'vize check'].map(typecheck => ({
    name: `Vue と TypeScript: ${typecheck}`,
    files: { 'a.vue': '', 'a.ts': '', ...both('oxlint', 'oxfmt --check', typecheck) },
    want: [],
  })),
  {
    name: 'Python',
    files: { 'a.py': '', ...both('ruff check') },
    want: ['ruff format@ci', 'ruff format@hook'],
  },
  {
    name: 'ワークフロー: キーの後ろのコメント',
    files: { ...both(), [ci]: workflow('actionlint').replace('steps:', 'steps: # comment') },
    want: [],
  },
  {
    name: 'ワークフロー',
    files: { '.github/workflows/a.yaml': workflow('make') },
    want: ['actionlint@ci', 'actionlint@hook'],
  },
])

// shfmt は直接呼び、shellcheck の呼び方だけを変える
const viaShell = (run: string, files: Files = {}) => ({
  ...sh,
  ...both('shfmt -d a', run),
  ...files,
})
const missing = ['shellcheck@ci', 'shellcheck@hook']

table('コマンドの読み方', [
  ...[
    'mise exec -- shellcheck a',
    'mise exec node@26 -- pnpm exec shellcheck a',
    "git ls-files -z '*.sh' | xargs -0 shellcheck --norc",
    'env -u GIT_DIR A="b c" node_modules/.bin/shellcheck a',
    '|\n          # comment\n          cd x &&\n            shellcheck a',
    '>-\n          if ! shellcheck\n          a; then exit 1; fi',
    '"git ls-files | xargs shellcheck" # comment',
    `test -z "$(shellcheck a)"`,
    `out="x $(echo "$(shellcheck a)")"`,
    `if [ -n "$(shellcheck a)" ]; then exit 1; fi`,
    'A=$(date) shellcheck a',
    '(cd x; shellcheck a)',
    'diff <(shellcheck a) b',
    'a=(b $(shellcheck a))',
    'echo "<($X" && shellcheck a',
    '|\n          a=(b\n            c)\n          shellcheck a',
    "|\n          cat <<'E' | tr a b\n            it's\n          E\n          shellcheck a",
    '|\n          cat <<< E\n          shellcheck a\n          E',
    '|\n          cat <<A\n          A\n          shellcheck a\n          cat <<A\n          A',
    '|\n          case $x in\n            a) shellcheck a;;\n          esac',
  ].map(run => ({ name: `呼んでいる: ${run}`, files: viaShell(run), want: [] })),
  ...[
    'echo shellcheck',
    'echo "x; shellcheck a"',
    'echo "\\"; shellcheck a"',
    'mise install shellcheck',
    'shellcheck --version',
    'my-shellcheck a',
    'shellcheck-x a',
    'true # shellcheck a',
    '|\n          true\n          # shellcheck a',
    'echo $(date) shellcheck a',
    'echo "$(date)" shellcheck a',
    'brew install $(cat x) shellcheck shfmt',
    'diff <(date) shellcheck',
    'tools=(shellcheck shfmt)',
    '|\n          tools+=(\n            shellcheck\n            shfmt\n          )',
    '|\n          cat <<E >x\n          shellcheck a\n          E',
    '|\n          cat <<-"E"\n          shellcheck a\n          E',
    '|\n          case $x in\n            shellcheck) true;;\n          esac',
  ].map(run => ({ name: `呼んでいない: ${run}`, files: viaShell(run), want: missing })),
])

const mise = (body: string) => ({ 'mise.toml': `[tools]\nshellcheck = "1"\n\n${body}` })

table('make・pnpm・mise を経由する', [
  {
    name: 'make',
    files: viaShell('make lint', {
      Makefile:
        'RUN := mise exec --\nSH = $(wildcard *.sh)\n.PHONY: lint\nlint: ## shellcheck\n\t@$(RUN) shellcheck \\\n\t  $(SH)\n',
    }),
    want: [],
  },
  ...[
    '$(BIN)/shellcheck a',
    '$$(command -v nice) shellcheck a',
    '@A=1 $(RUN) shellcheck a',
    'test -z "$$(shellcheck a)"',
  ].map(line => ({
    name: `make: ${line}`,
    files: viaShell('make lint', { Makefile: `lint:\n\t${line}\n` }),
    want: [],
  })),
  {
    name: 'make の引数にある変数',
    files: viaShell('make lint', { Makefile: 'lint:\n\t@echo $(APP) shellcheck a\n' }),
    want: missing,
  },
  {
    name: 'make の依存と $(MAKE)',
    files: viaShell('make a', { Makefile: 'a: b\nb:\n\t$(MAKE) c\nc:\n\tshellcheck a\n' }),
    want: [],
  },
  {
    name: 'make の別の目標',
    files: viaShell('make fmt', { Makefile: 'fmt:\n\ttrue\nlint:\n\tshellcheck a\n' }),
    want: missing,
  },
  {
    name: 'make の別のディレクトリ',
    files: viaShell('make -C x lint', { Makefile: 'lint:\n\tshellcheck a\n' }),
    want: missing,
  },
  {
    name: 'make の循環',
    files: viaShell('make a', { Makefile: 'a: b\nb: a\n' }),
    want: missing,
  },
  ...['pnpm run lint', 'pnpm lint', 'npm run lint', 'mise exec -- pnpm run lint'].map(run => ({
    name: run,
    files: viaShell(run, { 'package.json': pkg({ lint: 'x && shellcheck a' }) }),
    want: [],
  })),
  {
    name: 'pnpm の別のスクリプト',
    files: viaShell('pnpm run fmt', { 'package.json': pkg({ lint: 'shellcheck a', fmt: 'x' }) }),
    want: missing,
  },
  ...[
    `run = "mise exec -- shellcheck \\"a\\""`,
    "run = 'shellcheck a'",
    `run = """\n[ -n "$x" ]\nshellcheck a\n"""`,
    "run = '''\nshellcheck a\n'''",
    'run = [\n  "true", # comment\n  "shellcheck a",\n]',
    `run = ['''true''', "shellcheck a"]`,
    'run = ["shellcheck a", { task = "b" }]',
  ].map(run => ({
    name: `mise: ${run}`,
    files: viaShell('mise run sh:lint -- a', mise(`[tasks."sh:lint"]\n${run}\n`)),
    want: [],
  })),
  {
    name: 'mise の依存',
    files: viaShell(
      'mise run a',
      mise('[tasks.a]\ndepends = ["b"]\n\n[tasks.b]\nrun = "shellcheck a"\n'),
    ),
    want: [],
  },
  {
    name: 'mise の別のタスク',
    files: viaShell('mise run a', mise('[tasks.a]\nrun = "x"\n\n[tasks.b]\nrun = "shellcheck"\n')),
    want: missing,
  },
])

table('長い入力でも時間の上限までに終わる', [
  { name: 'YAML の - の並び', files: { 'lefthook.yml': `${'-  '.repeat(40)}x\n` }, want: [] },
  {
    name: 'YAML の長い空白',
    files: viaShell(`true\n          b${' '.repeat(200_000)}c`),
    want: missing,
  },
  ...[`${'#'.repeat(60)}\n`, "'''a''', ".repeat(40)].map(text => ({
    name: `mise の読めない配列: ${text.slice(0, 10)}`,
    files: viaShell('mise run a', mise(`[tasks.a]\nrun = [\n${text}{ task = "b" }]\n`)),
    want: missing,
  })),
])

const matrix = (values: string, run: string) =>
  `name: CI\njobs:\n  make:\n    strategy:\n      matrix:\n        target: ${values}\n    steps:\n      - run: actionlint\n      - run: ${run}\n        env:\n          GOAL: \${{ matrix.target }}\n`
const withMatrix = (values: string, run: string) => ({
  ...sh,
  Makefile: 'test:\n\ttrue\nlint:\n\tshellcheck a\n\tshfmt -d a\n',
  'lefthook.yml': hook('actionlint', 'make lint'),
  [ci]: matrix(values, run),
})

table('matrix', [
  { name: '環境変数で渡す', files: withMatrix('[test, lint]', 'make "$GOAL"'), want: [] },
  {
    name: '直接書く',
    files: withMatrix('\n          - test\n          - lint', 'make ${{ matrix.target }}'),
    want: [],
  },
  {
    name: '目標がない',
    files: withMatrix('[test] # lint', 'make "$GOAL"'),
    want: ['shellcheck@ci', 'shfmt@ci'],
  },
  {
    name: 'コメントの変数',
    files: withMatrix('[test, lint]', '|\n          make test # $GOAL'),
    want: ['shellcheck@ci', 'shfmt@ci'],
  },
  {
    name: 'matrix を使わない',
    files: withMatrix('[test, lint]', 'make test'),
    want: ['shellcheck@ci', 'shfmt@ci'],
  },
])

const exceptions = (config: unknown) => ({ '.github/repo-check.json': JSON.stringify(config) })

table('例外', [
  {
    name: '正しい',
    files: {
      'a b.js': '',
      ...both('shfmt -d a', 'shellcheck a'),
      'c.sh': '',
      'lefthook.yml': hook('actionlint', 'shfmt -w'),
      ...exceptions({ 'a b.js': 'ブラウザが読む', 'shellcheck@hook': '遅い' }),
    },
    want: [],
  },
  {
    name: 'ほかのファイルと場所には効かない',
    files: { 'a.js': '', 'b.js': '', ...sh, ...exceptions({ 'a.js': 'x', 'shfmt@ci': 'x' }) },
    want: ['b.js', 'shellcheck@ci', 'shellcheck@hook', 'shfmt@hook'],
  },
  ...['a.js', 'a.rb'].flatMap(path =>
    ['', ' ', null].map(reason => ({
      name: `${path} の理由が ${JSON.stringify(reason)}`,
      files: { [path]: '', ...exceptions({ [path]: reason }) },
      want: [`"${path}" に、例外にする理由`],
    })),
  ),
  {
    name: 'ファイルがない',
    files: exceptions({ 'a.js': 'x' }),
    want: ['"a.js" は、もう当てはまらない'],
  },
  {
    name: '不足がもうない',
    files: { ...sh, ...both(...shell), ...exceptions({ 'shfmt@ci': 'x' }) },
    want: ['"shfmt@ci" は、もう当てはまらない'],
  },
  {
    name: '表にない種類',
    files: { 'dir/a b.rb': '', ...exceptions({ 'dir/a b.rb': 'x' }) },
    want: [],
  },
  {
    name: '表にない種類: 同じ種類のほかのファイルには効かない',
    files: { 'a.rb': '', 'dir/a.rb': '', ...exceptions({ 'a.rb': 'x' }) },
    want: ['dir/a.rb: 検査の要否'],
  },
  {
    name: '表にある種類',
    files: { '.npmrc': '', ...exceptions({ '.npmrc': 'x' }) },
    want: ['".npmrc" は、もう当てはまらない'],
  },
  {
    name: '表にない種類の指摘に、書く対象が出る',
    files: { 'dir/a.rb': '' },
    want: ['.github/repo-check.json に "dir/a.rb": "理由" を足します'],
  },
])

const named = (text: string) => ({ ...both(), [ci]: text + workflow('actionlint') })

table('GitHub Actions の画面に出る名前', [
  { name: 'ワークフロー', files: named('name: 検査\n'), want: [`${ci}:1: name`] },
  { name: 'run-name', files: named('\nrun-name: "A # 検査"\n'), want: [`${ci}:2: run-name`] },
  { name: 'ステップ', files: named('x:\n  - name: 検査\n'), want: [`${ci}:2: name`] },
  { name: '複数行', files: named('name: >-\n  a\n  検査\n'), want: [`${ci}:1: name`] },
  {
    name: 'コメントと run とほかのキー',
    files: named(
      '# name: 検査\nname: "A" # 検査\ny:\n  name: A # 検査\n    # 検査\nx:\n  run: |\n    name: 検査\n  name: B\n  # 検査\n  title: 検査\n',
    ),
    want: [],
  },
])

test('シンボリックリンクは見ない', () => {
  assert.deepEqual(check({ 'a.md': '' }, {}, { 'a.js': 'a.md' }).lines, [])
})

test('検査できないときは、理由を出して 2 で終わる', async t => {
  const config = '.github/repo-check.json'
  const cases: { files: Files; want: string }[] = [
    { files: {}, want: '追跡しているファイルがありません' },
    { files: { [config]: '{' }, want: `${config}: JSON として読めません: ` },
    ...['[]', 'null', '"x"'].map(text => ({
      files: { [config]: text },
      want: `${config} は {"対象": "理由"} の形`,
    })),
    { files: { 'package.json': '{' }, want: 'package.json: JSON として読めません: ' },
    ...['[]', 'null', '"x"'].map(text => ({
      files: { 'package.json': text },
      want: 'package.json: オブジェクトではありません',
    })),
    ...['[]', '"x"', '{ "a": 1 }', '{ "a": null }'].map(scripts => ({
      files: { 'package.json': `{ "scripts": ${scripts} }` },
      want: 'package.json: scripts は {"名前": "コマンド"} の形',
    })),
  ]
  for (const { files, want } of cases)
    await t.test(JSON.stringify(files), () => {
      const { status, stdout } = check(files)
      assert.equal(status, 2)
      assert.ok(stdout.startsWith(`repo-check: 検査できません: ${want}`), stdout)
    })
})

test('ファイル名を GitHub Actions の命令にしない', () => {
  const { stdout } = check({ '::error::x\n::warning::y.js': '' }, { GITHUB_ACTIONS: 'true' })
  const lines = stdout.trimEnd().split('\n')
  const token = /^::stop-commands::([\w-]{36})$/.exec(lines[0] ?? '')?.[1]
  assert.ok(token)
  assert.equal(lines.at(-1), `::${token}::`)
  assert.ok(lines[1]?.startsWith('::error::x\\u{a}::warning::y.js: JavaScript'))
})
