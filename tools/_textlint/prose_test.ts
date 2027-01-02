// Usage: node --test tools/_textlint/prose_test.ts

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import type { TxtNodeRange } from '@textlint/ast-node-types'
import {
  addedFindings,
  type ChangedRange,
  changedRanges,
  type LineRange,
  lineRange,
  normalize,
  touches,
} from './lines.ts'

const here = dirname(fileURLToPath(import.meta.url))
const work = mkdtempSync(join(tmpdir(), 'prose-'))
after(() => rmSync(work, { recursive: true, force: true }))

const env: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
}
for (const name of Object.keys(env)) {
  if (/^GIT_(?!CONFIG_)|^PROSE_BASE$/.test(name)) delete env[name]
}

function newRepo() {
  const root = mkdtempSync(join(work, 'repo-'))
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'test')
  git('config', 'user.email', 'test@example.com')
  return {
    root,
    git,
    write(path: string, text: string | Buffer) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    },
    commit() {
      git('add', '-A')
      git('commit', '-q', '--allow-empty', '-m', 'x')
    },
  }
}

type Repo = ReturnType<typeof newRepo>

function prose(cwd: string, args: string[] = [], extra: NodeJS.ProcessEnv = {}, tool = here) {
  const { status, stdout, stderr } = spawnSync('bash', [join(tool, 'run.sh'), ...args], {
    cwd,
    env: { ...env, ...extra },
    encoding: 'utf8',
  })
  const found = [...stdout.matchAll(/^(.+):([\d-]+): .*\((\S+)\)$/gm)].map(
    ([, path, lines, rule]) => `${path}:${lines} ${rule}`,
  )
  return { status, found, stdout, stderr }
}

test('変わった行の範囲', async t => {
  const cases: { name: string; patch: string; want: ChangedRange[] }[] = [
    { name: '1 行の変更', patch: '@@ -5 +5 @@ x\n-a\n+b\n', want: [{ first: 5, last: 5 }] },
    { name: '複数行の追加', patch: '@@ -4,0 +5,3 @@\n+a\n+b\n+c\n', want: [{ first: 5, last: 7 }] },
    {
      name: '途中の行の削除',
      patch: '@@ -5,2 +4,0 @@\n-a\n-b\n',
      want: [{ first: 4, last: 5, joined: true }],
    },
    {
      name: '先頭の行の削除',
      patch: '@@ -1 +0,0 @@\n-a\n',
      want: [{ first: 0, last: 1, joined: true }],
    },
    {
      name: 'ハンクが 2 つ',
      patch: '@@ -1 +1 @@\n-a\n+b\n@@ -9,0 +10 @@\n+c\n',
      want: [
        { first: 1, last: 1 },
        { first: 10, last: 10 },
      ],
    },
    {
      name: '本文がハンク見出しに似ている',
      patch: '@@ -1 +1 @@\n-a\n+@@ -7 +7 @@\n',
      want: [{ first: 1, last: 1 }],
    },
    { name: '差分なし', patch: '', want: [] },
  ]
  for (const { name, patch, want } of cases)
    await t.test(name, () => assert.deepEqual(changedRanges(patch), want))
})

test('5〜7 行目の文にかかるか', async t => {
  const cases: { name: string; range: ChangedRange; want: boolean }[] = [
    { name: '直前の行', range: { first: 4, last: 4 }, want: false },
    { name: '先頭の行', range: { first: 5, last: 5 }, want: true },
    { name: '途中の行', range: { first: 6, last: 6 }, want: true },
    { name: '末尾の行', range: { first: 7, last: 7 }, want: true },
    { name: '直後の行', range: { first: 8, last: 8 }, want: false },
    { name: '前から先頭まで', range: { first: 1, last: 5 }, want: true },
    { name: '末尾から後ろまで', range: { first: 7, last: 9 }, want: true },
    { name: '文を含む', range: { first: 1, last: 9 }, want: true },
    { name: '直前での削除', range: { first: 4, last: 5, joined: true }, want: false },
    { name: '先頭の次での削除', range: { first: 5, last: 6, joined: true }, want: true },
    { name: '末尾の前での削除', range: { first: 6, last: 7, joined: true }, want: true },
    { name: '直後での削除', range: { first: 7, last: 8, joined: true }, want: false },
  ]
  for (const { name, range, want } of cases) {
    await t.test(name, () => assert.equal(touches({ first: 5, last: 7 }, [range]), want))
  }
  await t.test('変更なし', () => assert.equal(touches({ first: 5, last: 7 }, []), false))
  await t.test('2 つ目の範囲', () =>
    assert.equal(
      touches({ first: 5, last: 7 }, [
        { first: 1, last: 1 },
        { first: 7, last: 7 },
      ]),
      true,
    ),
  )
})

test('文字の範囲がかかる行', async t => {
  const cases: { name: string; text?: string; range: TxtNodeRange; want: LineRange }[] = [
    { name: '1 行目', range: [0, 1], want: { first: 1, last: 1 } },
    { name: '末尾の改行を含む', range: [0, 2], want: { first: 1, last: 1 } },
    { name: '末尾の空行を含む', text: 'あ\n\n  い', range: [0, 5], want: { first: 1, last: 1 } },
    { name: '先頭の改行を含む', range: [1, 3], want: { first: 2, last: 2 } },
    { name: '2 行にわたる', range: [0, 3], want: { first: 1, last: 2 } },
    { name: '最後の行', range: [4, 6], want: { first: 3, last: 3 } },
  ]
  for (const { name, text = 'あ\nい\nう\n', range, want } of cases) {
    await t.test(name, () => assert.deepEqual(lineRange(text, range), want))
  }
})

test('比べるときの文', async t => {
  const cases: { name: string; text: string; want: string }[] = [
    { name: '空', text: '', want: '' },
    { name: '空白と改行だけ', text: ' \n\t\n', want: '' },
    { name: '前後の空白と改行', text: '\n あ い \n', want: 'あ い' },
    { name: '改行のない空白は残す', text: 'あ  い', want: 'あ  い' },
    { name: '字下げと行末の空白', text: 'あ  \n\t　い', want: 'あ\nい' },
    { name: '空行', text: 'あ\n \n\nい', want: 'あ\nい' },
    { name: 'CRLF', text: 'あ\r\n\r\nい', want: 'あ\nい' },
    { name: 'LF 以外の改行は残す', text: 'あ\r\u2028\u2029い', want: 'あ\r\u2028\u2029い' },
  ]
  for (const { name, text, want } of cases)
    await t.test(name, () => assert.equal(normalize(text), want))
  // 同期の処理は node:test の timeout では止まらないので、vm の timeout で打ち切る
  await t.test('長い空白でも時間が長さの 2 乗にならない', () => {
    const text = `あ${' '.repeat(500_000)}い`
    const result = runInNewContext('normalize(text)', { normalize, text }, { timeout: 10_000 })
    assert.ok(result === text)
  })
})

test('変更前にない指摘', async t => {
  // 指摘は「文 位置」で書き、1 行に 1 つずつ並べる。want は出す指摘の行番号
  const cases: {
    name: string
    before: string[]
    after: string[]
    changed: number[]
    want: number[]
  }[] = [
    { name: '変更前にない', before: [], after: ['x 0'], changed: [1], want: [1] },
    { name: '変えていない行', before: [], after: ['x 0'], changed: [], want: [] },
    { name: 'そのまま残る', before: ['x 0'], after: ['x 0'], changed: [1], want: [] },
    { name: '別の文', before: ['x 0'], after: ['y 0'], changed: [1], want: [1] },
    {
      name: '一部が同じ文',
      before: ['xy 0'],
      after: ['x 0', 'xyz 0'],
      changed: [1, 2],
      want: [1, 2],
    },
    {
      name: '同じ文の別の位置',
      before: ['x 1'],
      after: ['x 0', 'x 1'],
      changed: [1, 2],
      want: [1],
    },
    { name: '前に写す', before: ['x 0'], after: ['x 0', 'x 0'], changed: [1], want: [1] },
    { name: '後ろに写す', before: ['x 0'], after: ['x 0', 'x 0'], changed: [2], want: [2] },
    {
      name: '2 つを 3 つに',
      before: ['x 0', 'x 0'],
      after: ['x 0', 'x 0', 'x 0'],
      changed: [1],
      want: [1],
    },
    {
      name: '2 つのうち 1 つの行を変える',
      before: ['x 0', 'x 0'],
      after: ['x 0', 'x 0'],
      changed: [1],
      want: [],
    },
    { name: '2 つを 1 つに', before: ['x 0', 'x 0'], after: ['x 0'], changed: [1], want: [] },
    { name: '並べ替え', before: ['x 0', 'y 0'], after: ['y 0', 'x 0'], changed: [1, 2], want: [] },
  ]
  const parse = (findings: string[], ruleId = 'prh') =>
    findings.map((finding, i) => {
      const [text = '', offset] = finding.split(' ')
      return {
        ruleId,
        offset: Number(offset),
        sentence: { text, lines: { first: i + 1, last: i + 1 } },
      }
    })
  const added = (...args: Parameters<typeof addedFindings>) =>
    addedFindings(...args).map(({ sentence }) => sentence.lines.first)
  for (const { name, before, after, changed, want } of cases) {
    await t.test(name, () => {
      const ranges = changed.map(line => ({ first: line, last: line }))
      assert.deepEqual(added(parse(after), parse(before), ranges), want)
    })
  }
  await t.test('同じ文の別のルール', () =>
    assert.deepEqual(added(parse(['x 0']), parse(['x 0'], length), [{ first: 1, last: 1 }]), [1]),
  )
})

const a = (length: number) => 'あ'.repeat(length)
const over = `${a(101)}\n`
const length = 'sentence-length'

// 期待する指摘 (want) は「行 ルール」の形で書く
const textCases: { text: string; want: string[] }[] = [
  { text: a(99), want: [] },
  { text: a(100), want: [] },
  { text: a(101), want: [`1 ${length}`] },
  { text: `${a(99)}。`, want: [] },
  { text: `${a(100)}。`, want: [`1 ${length}`] },
  { text: `${a(60)}。${a(60)}。`, want: [] },
  { text: `${a(60)}<br>\n${a(60)}`, want: [] },
  { text: `${a(60)}<br>${a(60)}`, want: [] },
  { text: `${a(60)}<br/>\n${a(60)}<BR />\n${a(60)}`, want: [] },
  { text: `${a(60)}  \n${a(60)}`, want: [] },
  { text: `${a(60)}\\\n${a(60)}`, want: [] },
  { text: `- ${a(60)}<br>\n  ${a(60)}`, want: [] },
  { text: `短い<br>\n${a(101)}<br>\n短い`, want: [`2 ${length}`] },
  { text: `${a(60)}\n${a(60)}`, want: [`1-2 ${length}`] },
  { text: `${a(60)}[${a(30)}](https://example.com/${'x'.repeat(100)})`, want: [] },
  { text: `${a(90)}[${a(9)}](https://example.com)`, want: [] },
  { text: `${a(90)}[${a(10)}](https://example.com)`, want: [`1 ${length}`] },
  { text: `${a(60)} https://example.com/${'x'.repeat(100)} ${a(30)}`, want: [] },
  { text: `${a(60)} https://example.com/${a(60)}`, want: [`1 ${length}`] },
  { text: 'word '.repeat(40), want: [] },
  { text: `| 表 |\n| --- |\n| ${a(101)} |`, want: [] },
  { text: `> ${a(101)}`, want: [] },
  // インラインコードと URL は 1 字と数える
  ...[
    '`x`',
    `\`${'x'.repeat(200)}\``,
    `\`https://example.com/${'x'.repeat(100)}\``,
    `https://example.com/${'x'.repeat(100)}`,
    `<http://example.com/${'x'.repeat(100)}>`,
    `**\`${'x'.repeat(100)}\`**`,
    `*${'`xx`'}*`,
    `~~**${'`xx`'}**~~`,
  ].flatMap(one => [
    { text: `${a(98)} ${one}`, want: [] },
    { text: `${a(96)} ${one} あ`, want: [] },
    { text: `${a(99)} ${one}`, want: [`1 ${length}`] },
  ]),
  // リンクは文字の数に、URL の 1 字を足す
  ...[
    `[あい](https://example.com/${'x'.repeat(100)})`,
    '[あい](x.md "題")',
    `**[あい](${'x'.repeat(100)}.md)**`,
    `[あ${'`xxx`'}](x.md)`,
    '[**`xxx`**.](x.md)',
    '[あhttps://example.com](https://example.com)',
  ].flatMap(link => [
    { text: `${a(95)} ${link}`, want: [] },
    { text: `${a(96)} ${link}`, want: [] },
    { text: `${a(97)} ${link}`, want: [`1 ${length}`] },
  ]),
  // 参照形式のリンクは文に URL を書かないので、文字だけを数える
  { text: `${a(97)}[あい${'`xxx`'}][x]\n\n[x]: https://example.com`, want: [] },
  { text: `${a(98)}[あい${'`xxx`'}][x]\n\n[x]: https://example.com`, want: [`1 ${length}`] },
  // 原文の字下げ・絵文字・文字参照・太字などで、行がずれない
  ...[
    (x: string) => `- 一。\n  二。\n  三。\n  ${x}`,
    (x: string) => `1. 一。\n   二。\n   三。\n   ${x}`,
    (x: string) => `- 一\n  - 二。\n    三。\n    ${x}`,
    (x: string) => `🎉 完了。😀 短い。\n✅ 済み。\n🚀 速い。\n${x}`,
    (x: string) => `\`x\` は &lt;name&gt; です。\n&amp;&#x1f600;\\*。\n三。\n${x}`,
    (x: string) => `- **設定の手順。\n  短い**です。\n  三。\n  ${x}`,
    (x: string) => `- 一 \`a\n  b\`。<br>\n  三。  \n  ${x}`,
  ].flatMap(text => [
    { text: text('設定を行う。'), want: ['4 prh'] },
    { text: text('**新しい版**を使う。'), want: ['4 prh'] },
    { text: text(`${a(101)}。`), want: [`4 ${length}`] },
  ]),
  { text: '> 一。\n> 設定を行う。', want: [] },
  { text: '\ufeffテストを流す。', want: ['1 prh'] },
  { text: '`v1` は新しい版\n\n次の段落', want: ['1 prh'] },
  // 実行する
  ...[
    'テストを流す',
    '手元でコマンドを流して確認する',
    '`make test` を流す',
    '`make test`を手元で流した',
    'CI も流さない',
    '検査だけを流す',
    'lint を流せば',
  ].map(text => ({ text, want: ['1 prh'] })),
  ...[
    'お湯を流す',
    '**お湯** を流す',
    '[冷却水](x.md) を流す',
    '電流を流す',
    'テストの流れ',
    'テストが流れる',
    'テストでお湯を流す',
    'テストをしながら、お湯を流す',
    '`spans` を OpenTelemetry に流す',
    'クエリの結果を流し込む',
    'ジョブをキューへ流す',
    '`stdout` をファイルへ流す',
    'スクリプトを流し込む',
    '`テストを流す` と書かない',
  ].map(text => ({ text, want: [] })),
  // バージョン
  ...[
    '新しい版を使う',
    'Go の版',
    'この版では動かない',
    '変更後（版は同じ）',
    '版を上げる',
    '### 版を上げるとき',
    '- 版は 1 か所にまとめる',
    '**版** を上げる',
    '詳しくは次のとおり: 版を上げる',
    '次のとおり：版を上げる',
  ].map(text => ({ text, want: ['1 prh'] })),
  ...[
    '本を出版する',
    'この版権は作者にある',
    '日本語版を読む',
    'Windows 版を使う',
    '第2版',
    '第 2 版',
    '安定版',
    'この版画',
    '本の版を重ねる',
    '**英語**版',
    '英語**版**',
    '[英語](x.md)版',
    '`v1`版',
    '版画を飾る',
    '- 版権について',
  ].map(text => ({ text, want: [] })),
  { text: '| 版を上げる |\n| --- |\n| 短い |', want: ['1 prh'] },
  { text: '| 表 |\n| --- |\n| 版を上げる |', want: ['3 prh'] },
  { text: '短い<br>\n版を上げる', want: ['2 prh'] },
  // 確認・検証
  ...[
    'この確かめをしない',
    '確かめが外れる',
    '確かめの限界',
    '確かめにだけ使う',
    '確かめでは防げない',
    '確かめは済んだ',
    '- SHA の確かめ',
    'この確かめ。',
    '# 確かめ',
    '目で見る確かめ<br>',
    '確かめも足す',
    '確かめから始める',
    '確かめなしでマージする',
  ].map(text => ({ text, want: ['1 prh'] })),
  ...[
    '値を確かめる',
    '値を確かめた',
    '確かめて直す',
    '値を確かめ、次に進む',
    '確かめ方',
    '確かめながら',
    '確かめに行く',
    '確かめはじめる',
    '確かめがたい',
    '確かめはしない',
    '確かめられない',
    '内容をお確かめのうえ',
    '確かめない',
    '確かめなければ',
    '確かめなさい',
    '- 値を確かめ',
    '両方で確かめ<br>',
    '値を確かめ。',
    '確かめもしない',
    '確かめもせず',
    '確かめる。',
  ].map(text => ({ text, want: [] })),
  // 検出する
  ...[
    '検査が誤字を拾う',
    'CI で文書の誤りを拾えない',
    'lint が拾った誤り',
    'cSpell は誤字を拾わない',
    'テストで拾えないバグ',
    'lint が拾う',
    'lint が拾う<br>',
    '検査で拾えないこと',
    'この不具合はテストでは拾えない',
    '誤りは lint が拾う',
    '誤りは lint が拾います。',
    'テストで拾えない',
    'cSpell は拾わない',
  ].map(text => ({ text, want: ['1 prh'] })),
  ...[
    'ゴミを拾う',
    'テストではマイクが拾う',
    'テストでノイズを拾う',
    '環境変数を拾わない',
    '検査が終わる。誤字を拾う',
    'CI で環境変数を拾う',
    'CI は .env を拾う',
    'テストで使う値を設定から拾う',
    'テストで使うフィクスチャを拾う',
    'テストで拾う値',
    'テストで拾う `PORT`',
    'テストで拾う**値**',
    '人が誤字を拾う',
  ].map(text => ({ text, want: [] })),
  // 冗長な「〜を行う」
  ...[
    '対応を行う',
    '確認を行い、次に進む',
    '設定を行った',
    '検証を行って',
    '変更を行わない',
    '実行を行える',
    '確認を行おう',
    '設定を行おう',
    '設定を行います',
    '対応を行えば',
    '動作確認を行う',
    '- 注意・退場等の対応を行うことがあります',
  ].map(text => ({ text, want: ['1 prh'] })),
  ...[
    '設定を行ごとに読む',
    '変更を行単位で見る',
    '確認を行の先頭に書く',
    '設定を行に分ける',
    '対応する',
    '作業を行う',
    '対応が行われる',
    '行を変更する',
    '変更を行および列で見る',
    '変更を行おきに反映する',
    '設定を行および列ごとに読む',
  ].map(text => ({ text, want: [] })),
  // 既知のリスク
  { text: '前からある危険', want: ['1 prh'] },
  { text: '前からある機能の危険', want: [] },
]

test('文章ごとの指摘', async t => {
  const repo = newRepo()
  textCases.forEach(({ text }, i) => repo.write(`${i}.md`, text))
  repo.git('add', '-A')
  const { status, found, stderr } = prose(repo.root, ['--all'])
  assert.equal(status, 1, stderr)
  for (const [i, { text, want }] of textCases.entries()) {
    const name = text.length > 40 ? `${text.slice(0, 20)}…${text.slice(-20)}` : text
    await t.test(JSON.stringify(name), () => {
      const got = found
        .filter(line => line.startsWith(`${i}.md:`))
        .map(line => line.slice(`${i}.md:`.length))
      assert.deepEqual(got, want)
    })
  }
  // prh は読めない正規表現を文字列として扱うので、どの語も少なくとも 1 つは指摘される例を持つようにする
  await t.test('辞書のどの語にも指摘する例がある', () => {
    const expected = [
      ...readFileSync(join(here, 'prh.yml'), 'utf8').matchAll(/expected: (.+)/g),
    ].map(([, word = '']) => word)
    const { stdout } = spawnSync('bash', [join(here, 'run.sh'), '--all'], {
      cwd: repo.root,
      env,
      encoding: 'utf8',
    })
    assert.deepEqual(
      expected.filter(word => !stdout.includes(`=> ${word.replace('$1', '対応')} `)),
      [],
    )
  })
})

test('指摘の表示', async t => {
  const cases: { name: string; path?: string; text: string; want: string[] }[] = [
    {
      name: '長さ',
      text: `短い。いろは${a(98)}`,
      want: [
        `a.md:1: 101 字の文です。文を分けるか箇条書きにして、100 字以内にしてください 「いろは${a(17)}…」 (sentence-length)`,
      ],
    },
    {
      name: '同じ行の長い文が 2 つ',
      text: `い${a(100)}。う${a(100)}。`,
      want: ['い', 'う'].map(
        head =>
          `a.md:1: 102 字の文です。文を分けるか箇条書きにして、100 字以内にしてください 「${head}${a(19)}…」 (sentence-length)`,
      ),
    },
    {
      name: '先頭で改行する長い文',
      text: `- いろは\n  ${a(97)}`,
      want: [
        `a.md:1-2: 103 字の文です。文を分けるか箇条書きにして、100 字以内にしてください 「いろは\\n  ${a(14)}…」 (sentence-length)`,
      ],
    },
    {
      name: '20 字目が絵文字の長い文',
      text: `${a(19)}😀${a(90)}`,
      want: [
        `a.md:1: 111 字の文です。文を分けるか箇条書きにして、100 字以内にしてください 「${a(19)}😀…」 (sentence-length)`,
      ],
    },
    {
      name: '活用の途中で一致し、前後が 10 字',
      text: '手元でコマンドを何度も流して確かめてから次に進',
      want: [
        'a.md:1: 流し => 実行する 「…元でコマンドを何度も【流し】て確かめてから次に進」 (prh)',
      ],
    },
    {
      name: '前が 10 字、後ろが 11 字',
      text: '元でコマンドを何度も流して確かめてから次に進む',
      want: [
        'a.md:1: 流し => 実行する 「元でコマンドを何度も【流し】て確かめてから次に進…」 (prh)',
      ],
    },
    {
      name: '同じ行の同じ語が 2 つ',
      text: '版を上げる。版を下げる。',
      want: [
        'a.md:1: 版 => バージョン 「【版】を上げる。版を下げる…」 (prh)',
        'a.md:1: 版 => バージョン 「版を上げる。【版】を下げる。」 (prh)',
      ],
    },
    {
      name: '行の先頭で一致する折り返した文',
      text: '- 一。\n  新しい\n  版\n  を使う。\n  三。',
      want: ['a.md:3: 版 => バージョン 「新しい\\n  【版】\\n  を使う。」 (prh)'],
    },
    {
      name: '印の付く段落の先頭と、インラインコードの直後',
      text: '版を `x`版を\n\n`make`を流す `x`',
      want: [
        'a.md:1: 版 => バージョン 「【版】を `x`版を」 (prh)',
        'a.md:3: 流す => 実行する 「`make`を【流す】 `x`」 (prh)',
      ],
    },
    {
      name: '行の字下げは表示しない',
      text: '- 一\n  - 版を使う',
      want: ['a.md:2: 版 => バージョン 「- 【版】を使う」 (prh)'],
    },
    {
      name: '絵文字を途中で切らない',
      text: `${'😀'.repeat(11)}版を${'😀'.repeat(11)}`.replace('版', 'の版'),
      want: [`a.md:1: 版 => バージョン 「…${'😀'.repeat(9)}の【版】を${'😀'.repeat(9)}…」 (prh)`],
    },
    {
      name: '文中の制御文字',
      text: '\u001b[31mこの版を\t\u007f\u0085\u202e上\u2028げる\r\n',
      want: [
        'a.md:1: 版 => バージョン 「\\u{1b}[31mこの【版】を\\t\\u{7f}\\u{85}\\u{202e}上\\u{2028}げる」 (prh)',
      ],
    },
    {
      name: 'ファイル名の制御文字',
      path: '改\n行\u001b.md',
      text: '版を使う',
      want: ['改\\n行\\u{1b}.md:1: 版 => バージョン 「【版】を使う」 (prh)'],
    },
  ]
  for (const { name, path = 'a.md', text, want } of cases) {
    await t.test(name, () => {
      const repo = newRepo()
      repo.write(path, text)
      repo.git('add', '-A')
      const { stdout, stderr } = prose(repo.root, ['--all'])
      assert.deepEqual(stdout.split('\n').slice(0, -3), want, stderr)
    })
  }
})

type ModeCase = {
  name: string
  base?: Record<string, string | Buffer>
  prepare?: (repo: Repo) => void
  config?: Record<string, string>
  change: (repo: Repo) => void
  want: string[]
}

// main に base をコミットし、ブランチで change をしたあとの検査
const modeCases: ModeCase[] = [
  {
    name: '変えていない行の違反は出さない',
    base: { 'a.md': `${over}\n短い\n\n${over}` },
    change: r => r.write('a.md', `${over}\n変えた\n\n${over}`),
    want: [],
  },
  {
    name: '変えた行の違反だけを出す',
    base: { 'a.md': `${over}\n短い\n\n${over}` },
    change: r => r.write('a.md', `${over}\n${over}\n${over}`),
    want: [`a.md:3 ${length}`],
  },
  {
    name: '複数行の文の途中だけを変える',
    base: { 'a.md': `${a(50)}\n${a(50)}\n${a(50)}\n\n短い\n` },
    change: r => r.write('a.md', `${a(50)}\n${a(49)}い\n${a(50)}\n\n短い\n`),
    want: [`a.md:1-3 ${length}`],
  },
  ...[
    { rule: length, before: `短い\n${a(50)}`, after: `${a(60)}\n${a(50)}`, lines: '1-2' },
    { rule: 'prh', before: 'まずお湯\nを流す', after: 'まず `make test`\nを流す', lines: '2' },
    { rule: 'prh', before: '安定\n版を使う', after: '安定した\n版を使う', lines: '2' },
  ].map(({ rule, before, after, lines }) => ({
    name: `前の行だけを変えた文の ${rule} (${after.slice(-8).replace('\n', ' ')})`,
    base: { 'a.md': `${before}\n` },
    change: (r: Repo) => r.write('a.md', `${after}\n`),
    want: [`a.md:${lines} ${rule}`],
  })),
  ...[
    { name: '字下げ', text: (x: string, y: string) => `- 一。\n  二。\n  ${x}\n  ${y}\n` },
    {
      name: '絵文字',
      text: (x: string, y: string) => `🎉 完了。😀 短い。\n✅ 済み。\n${x}\n${y}\n`,
    },
    {
      name: '文字参照',
      text: (x: string, y: string) => `\`x\` は &lt;name&gt; です。\n二。\n${x}\n${y}\n`,
    },
    {
      name: '太字',
      text: (x: string, y: string) => `- **設定の手順。\n  短い**です。\n  ${x}\n  ${y}\n`,
    },
  ].flatMap(({ name, text }) =>
    [
      { rule: 'prh', bad: '設定を行う。' },
      { rule: length, bad: `${a(101)}。` },
    ].flatMap(({ rule, bad }) => [
      {
        name: `${name}があっても、変えた行の ${rule} を出す`,
        base: { 'a.md': text('三。', '短い。') },
        change: (r: Repo) => r.write('a.md', text('三。', bad)),
        want: [`a.md:4 ${rule}`],
      },
      {
        name: `${name}があっても、変えていない次の行の ${rule} は出さない`,
        base: { 'a.md': text('三。', bad) },
        change: (r: Repo) => r.write('a.md', text('変えた。', bad)),
        want: [],
      },
    ]),
  ),
  {
    name: '同じ段落の別の文は出さない',
    base: { 'a.md': '短い。\nテストを流す。\n短い<br>\nテストを流す\n' },
    change: r => r.write('a.md', '変えた。\nテストを流す。\n変えた<br>\nテストを流す\n'),
    want: [],
  },
  ...[
    { name: '文を足す', after: `${a(101)}。テストを流す。短い。足した。`, want: [] },
    { name: '間に文を足す', after: `${a(101)}。足した。テストを流す。短い。`, want: [] },
    { name: '文を消す', after: `${a(101)}。テストを流す。`, want: [] },
    { name: '文を入れ替える', after: `短い。テストを流す。${a(101)}。`, want: [] },
    { name: '段落をリストにする', after: `- ${a(101)}。\n- テストを流す。短い。`, want: [] },
    {
      name: '長い文を変える',
      after: `${a(102)}。テストを流す。短い。`,
      want: [`a.md:1 ${length}`],
    },
    {
      name: '言い換えのある文を変える',
      after: `${a(101)}。またテストを流す。短い。`,
      want: ['a.md:1 prh'],
    },
    {
      name: '同じ行に文を写す',
      after: `${a(101)}。テストを流す。短い。テストを流す。`,
      want: ['a.md:1 prh'],
    },
    {
      name: '前の段落に文を写す',
      after: `テストを流す。\n\n${a(101)}。テストを流す。短い。`,
      want: ['a.md:1 prh'],
    },
  ].map(({ name, after, want }) => ({
    name: `長い行で${name}`,
    base: { 'a.md': `${a(101)}。テストを流す。短い。\n` },
    change: (r: Repo) => r.write('a.md', `${after}\n`),
    want,
  })),
  // 変更前に同じ文があっても、指摘がなかったなら出す
  ...[
    {
      name: '引用を本文に移す',
      before: '> 手元でコマンドを流す。\n',
      after: '手元でコマンドを流す。\n',
      want: ['a.md:1 prh'],
    },
    {
      name: '表のセルを本文に移す',
      before: `| 表 |\n| --- |\n| ${a(130)} |\n`,
      after: `${a(130)}\n`,
      want: [`a.md:1 ${length}`],
    },
    {
      name: '見出しを本文に移す',
      before: `# ${a(120)}\n`,
      after: `${a(120)}\n`,
      want: [`a.md:1 ${length}`],
    },
    {
      name: '表のセルの、言い換えのある長い文を本文に移す',
      before: `| 表 |\n| --- |\n| 版を${a(120)} |\n`,
      after: `版を${a(120)}\n`,
      want: [`a.md:1 ${length}`],
    },
    {
      name: '前の文を変えて、辞書に一致するようにする',
      before: '終わった！版を上げる。\n',
      after: '終わった。版を上げる。\n',
      want: ['a.md:1 prh'],
    },
    {
      name: '前の文を変えて、2 つある語の両方が辞書に一致するようにする',
      before: '終わった！版を上げ、\n版を下げる。\n',
      after: '終わった。版を上げ、\n版を下げる。\n',
      want: ['a.md:1 prh'],
    },
    {
      name: '指摘のある文を残し、同じ文の引用を本文に移す',
      before: 'テストを流す。\n\n> テストを流す。\n',
      after: 'テストを流す。\n\nテストを流す。\n',
      want: ['a.md:3 prh'],
    },
  ].map(({ name, before, after, want }) => ({
    name,
    base: { 'a.md': before },
    change: (r: Repo) => r.write('a.md', after),
    want,
  })),
  // 1 つの文に、長さの指摘と同じ語の指摘 2 つがある
  ...[
    { name: '残して文を足す', after: (x: string) => `${x}足した。`, want: [] },
    {
      name: '写す',
      after: (x: string) => `${x}\n${x}`,
      want: [`a.md:2 ${length}`, 'a.md:2 prh', 'a.md:2 prh'],
    },
    {
      name: '変える',
      after: (x: string) => `また${x}`,
      want: [`a.md:1 ${length}`, 'a.md:1 prh', 'a.md:1 prh'],
    },
  ].map(({ name, after, want }) => {
    const sentence = `版を上げ、版を下げる${a(100)}。`
    return {
      name: `指摘が 3 つある文を${name}`,
      base: { 'a.md': `${sentence}\n` },
      change: (r: Repo) => r.write('a.md', `${after(sentence)}\n`),
      want,
    }
  }),
  {
    name: '折り返した文の改行を CRLF に変える',
    base: { 'a.md': `${a(60)}\n${a(60)}\n\n手元で\nテストを流す\n` },
    change: r => r.write('a.md', `${a(60)}\r\n${a(60)}\r\n\r\n手元で\r\nテストを流す\r\n`),
    want: [],
  },
  {
    name: '文の後ろに空白と <br> を足す',
    base: { 'a.md': '版を上げる\n' },
    change: r => r.write('a.md', '版を上げる <br>\n足した\n'),
    want: [],
  },
  {
    name: 'リストの階層だけを変える',
    base: { 'a.md': `- 短い\n- ${a(60)}\n  ${a(60)}\n- 手元で\n  テストを流す\n` },
    change: r =>
      r.write('a.md', `- 短い\n  - ${a(60)}\n    ${a(60)}\n  - 手元で\n    テストを流す\n`),
    want: [],
  },
  {
    name: '表の別のセルと別の文を変える',
    base: { 'a.md': '| 表 | 列 |\n| --- | --- |\n| 短い | 短い。版を上げる<br>短い |\n' },
    change: r =>
      r.write(
        'a.md',
        '| 表 | 列 |\n| --- | --- |\n| 版を変える | 変えた。版を上げる<br>変えた |\n',
      ),
    want: ['a.md:3 prh'],
  },
  {
    name: '表のセルの文を変える',
    base: { 'a.md': '| 表 |\n| --- |\n| 版を上げる |\n' },
    change: r => r.write('a.md', '| 表 |\n| --- |\n| 版を変える |\n'),
    want: ['a.md:3 prh'],
  },
  {
    name: '見出しの別の文を変える',
    base: { 'a.md': '# 短い。版を上げる\n' },
    change: r => r.write('a.md', '# 変えた。版を上げる\n'),
    want: [],
  },
  {
    name: '変更前が UTF-8 ではない',
    base: { 'a.md': Buffer.from(over, 'utf16le') },
    change: r => r.write('a.md', over),
    want: [`a.md:1 ${length}`],
  },
  {
    name: 'シンボリックリンクを通常のファイルにする',
    prepare: r => symlinkSync('テストを流す', join(r.root, 'a.md')),
    change(r) {
      rmSync(join(r.root, 'a.md'))
      r.write('a.md', 'テストを流す')
    },
    want: ['a.md:1 prh'],
  },
  {
    name: '行の削除で文がつながる',
    base: { 'a.md': `${a(60)}\n\n${a(60)}\n` },
    change: r => r.write('a.md', `${a(60)}\n${a(60)}\n`),
    want: [`a.md:1-2 ${length}`],
  },
  {
    name: '新規のファイル',
    change: r => r.write('docs/新しい #1.md', over),
    want: [`docs/新しい #1.md:1 ${length}`],
  },
  {
    name: '名前が記号で始まる',
    change: r => r.write(':(top)a.md', over),
    want: [`:(top)a.md:1 ${length}`],
  },
  { name: '拡張子が大文字', change: r => r.write('A.MD', over), want: [`A.MD:1 ${length}`] },
  {
    name: '改名だけ',
    base: { 'a.md': over },
    change: r => renameSync(join(r.root, 'a.md'), join(r.root, 'b c.md')),
    want: [],
  },
  {
    name: '改名して 1 行足す',
    base: { 'a.md': `${over}\n`.repeat(5) },
    change(r) {
      rmSync(join(r.root, 'a.md'))
      r.write('b c.md', `${`${over}\n`.repeat(5)}テストを流す\n`)
    },
    want: ['b c.md:11 prh'],
  },
  {
    name: '改名して、指摘のある行に文を足す',
    base: { 'a.md': `${'短い\n\n'.repeat(9)}テストを流す。\n` },
    change(r) {
      rmSync(join(r.root, 'a.md'))
      r.write('b.md', `${'短い\n\n'.repeat(9)}テストを流す。足した。\n`)
    },
    want: [],
  },
  {
    name: '改名だけで Markdown にする',
    base: { 'a.txt': `${over}テストを流す` },
    change: r => renameSync(join(r.root, 'a.txt'), join(r.root, 'a.md')),
    want: [`a.md:1-2 ${length}`, 'a.md:2 prh'],
  },
  {
    name: '改名して Markdown にし、文を足す',
    base: { 'a.markdown': `${over}\n`.repeat(5) },
    change(r) {
      rmSync(join(r.root, 'a.markdown'))
      r.write('a.md', `${`${over}\n`.repeat(5)}テストを流す\n`)
    },
    want: [1, 3, 5, 7, 9].map(line => `a.md:${line} ${length}`).concat('a.md:11 prh'),
  },
  {
    name: '改名して Markdown でなくする',
    base: { 'a.md': over },
    change: r => renameSync(join(r.root, 'a.md'), join(r.root, 'a.txt')),
    want: [],
  },
  { name: '削除', base: { 'a.md': over }, change: r => rmSync(join(r.root, 'a.md')), want: [] },
  { name: 'Markdown ではない', change: r => r.write('a.txt', over), want: [] },
  {
    name: 'シンボリックリンク',
    base: { 'a.md': over },
    change: r => symlinkSync('a.md', join(r.root, 'b.md')),
    want: [],
  },
  {
    name: '属性でバイナリ扱いにしている',
    base: { '.gitattributes': '*.md binary\n', 'a.md': '短い\n' },
    change: r => r.write('a.md', `短い\n\n${over}`),
    want: [`a.md:3 ${length}`],
  },
  {
    name: '利用者の diff の設定に左右されない',
    config: {
      'diff.external': 'false',
      'diff.context': '9',
      'diff.interHunkContext': '9',
      'color.ui': 'always',
      'diff.noprefix': 'true',
    },
    base: { 'a.md': `短い\n\n${over}\n短い\n` },
    change: r => r.write('a.md', `変えた\n\n${over}\nテストを流す\n`),
    want: ['a.md:5 prh'],
  },
]

const modes: { title: string; args: string[]; finish: (repo: Repo) => void; cases: ModeCase[] }[] =
  [
    { title: '引数なし、コミット後', args: [], finish: r => r.commit(), cases: modeCases },
    // git add していない改名は、削除と新規に見える
    {
      title: '引数なし、git add の前',
      args: [],
      finish: () => {},
      cases: modeCases.filter(({ name }) => !name.startsWith('改名')),
    },
    { title: '--staged', args: ['--staged'], finish: r => r.git('add', '-A'), cases: modeCases },
  ]

for (const { title, args, finish, cases } of modes) {
  test(`変更した行 (${title})`, async t => {
    for (const { name, base = {}, prepare, config = {}, change, want } of cases) {
      await t.test(name, () => {
        const repo = newRepo()
        for (const [path, text] of Object.entries(base)) repo.write(path, text)
        prepare?.(repo)
        repo.commit()
        repo.git('switch', '-q', '-c', 'work')
        for (const [key, value] of Object.entries(config)) repo.git('config', key, value)
        change(repo)
        finish(repo)
        const { status, found, stderr } = prose(repo.root, args)
        assert.deepEqual(found, want, stderr)
        assert.equal(status, want.length > 0 ? 1 : 0, stderr)
      })
    }
  })
}

test('検査する内容とコミットの選び方', async t => {
  await t.test('--staged は作業ツリーではなくステージした内容を見る', () => {
    const repo = newRepo()
    repo.write('a.md', over)
    repo.write('b.md', '短い\n')
    repo.git('add', '-A')
    repo.write('a.md', '短い\n')
    repo.write('b.md', over)
    assert.deepEqual(prose(repo.root, ['--staged']).found, [`a.md:1 ${length}`])
  })
  await t.test('main が進んでも、main 側の変更は見ない', () => {
    const repo = newRepo()
    repo.commit()
    repo.git('branch', 'work')
    repo.write('a.md', over)
    repo.commit()
    repo.git('switch', '-q', 'work')
    repo.write('b.md', over)
    repo.commit()
    assert.deepEqual(prose(repo.root).found, [`b.md:1 ${length}`])
  })
  await t.test('PROSE_BASE で比べる先を変える', () => {
    const repo = newRepo()
    repo.commit()
    repo.git('switch', '-q', '-c', 'first')
    repo.write('a.md', over)
    repo.commit()
    repo.git('switch', '-q', '-c', 'second')
    repo.write('b.md', over)
    repo.commit()
    assert.deepEqual(prose(repo.root, [], { PROSE_BASE: 'first' }).found, [`b.md:1 ${length}`])
  })
  for (const { title, args, want } of [
    { title: '引数なしでは基準のコミット', args: [], want: ['a.md:1 prh'] },
    { title: '--staged では HEAD', args: ['--staged'], want: [] },
  ]) {
    await t.test(`変更前からあるかは、${title}と比べる`, () => {
      const repo = newRepo()
      repo.write('a.md', '短い。\n')
      repo.commit()
      repo.git('switch', '-q', '-c', 'work')
      repo.write('a.md', 'テストを流す。\n')
      repo.commit()
      repo.write('a.md', 'テストを流す。短い。\n')
      repo.git('add', '-A')
      assert.deepEqual(prose(repo.root, args).found, want)
    })
  }
  await t.test('サブディレクトリからでもリポジトリ全体を見る', () => {
    const repo = newRepo()
    repo.write('a.md', over)
    repo.write('sub/b.md', over)
    repo.git('add', '-A')
    assert.equal(prose(join(repo.root, 'sub'), ['--all']).found.length, 2)
  })
  for (const args of [['-a'], ['--', 'a.md']]) {
    await t.test(`フックの中で、git commit ${args[0]} がコミットする内容を見る`, () => {
      const repo = newRepo()
      repo.write('a.md', '短い\n')
      repo.commit()
      repo.write(
        '.git/hooks/pre-commit',
        `#!/bin/sh\nexec bash '${join(here, 'run.sh')}' --staged\n`,
      )
      execFileSync('chmod', ['+x', join(repo.root, '.git/hooks/pre-commit')])
      repo.write('a.md', over)
      assert.throws(() => repo.git('commit', '-q', '-m', 'x', ...args), /sentence-length/)
    })
  }
})

type MergeCase = {
  name: string
  base?: Record<string, string>
  ours?: (repo: Repo) => void
  // 2 つ以上なら、まとめて 1 回で取り込む
  theirs: ((repo: Repo) => void)[]
  resolve?: (repo: Repo) => void
  want: string[]
}

const writes = (path: string, text: string) => (r: Repo) => r.write(path, text)
const renames = (from: string, to: string) => (r: Repo) =>
  renameSync(join(r.root, from), join(r.root, to))

function startMerge(repo: Repo, { base = {}, ours, theirs, resolve }: MergeCase): void {
  for (const [path, text] of Object.entries(base)) repo.write(path, text)
  repo.commit()
  const branches = theirs.map((change, i) => {
    repo.git('switch', '-q', '-c', `theirs-${i}`, 'main')
    change(repo)
    repo.commit()
    return `theirs-${i}`
  })
  repo.git('switch', '-q', '-c', 'work', 'main')
  ours?.(repo)
  repo.commit()
  try {
    repo.git('merge', '--no-ff', '--no-commit', ...branches)
  } catch {
    // 衝突したときは resolve が直す
  }
  const heads = readFileSync(join(repo.root, '.git/MERGE_HEAD'), 'utf8')
  assert.equal(heads.match(/\n/g)?.length, theirs.length)
  resolve?.(repo)
  repo.git('add', '-A')
}

const bad = 'テストを流す。\n'
const gap = '短い\n\n'.repeat(9)
const numbered = (text: string, first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, i) => `${text}の ${first + i} 行目。\n`).join('')

const mergeCases: MergeCase[] = [
  {
    name: '衝突を解消し、別のファイルは取り込んだまま',
    base: { 'a.md': '元\n', 'b.md': '短い\n' },
    ours: writes('a.md', 'こちら\n'),
    theirs: [
      r => {
        r.write('a.md', 'あちら\n')
        r.write('b.md', `短い\n\n${bad}`)
      },
    ],
    resolve: writes('a.md', '両方\n'),
    want: [],
  },
  ...[
    { name: 'こちらの文を残す', text: '版を上げる。\n', want: [] },
    { name: '取り込む側の文を残す', text: bad, want: [] },
    { name: '両方の文を並べる', text: `版を上げる。\n${bad}`, want: [] },
    { name: '両方の文を 1 行に並べ、文を足す', text: `足した。版を上げる。${bad}`, want: [] },
    { name: '新しい文を書く', text: '設定を行う。\n', want: ['a.md:1 prh'] },
    {
      name: '両方の文を組み合わせる',
      text: '版を上げ、テストを流す。\n',
      want: ['a.md:1 prh', 'a.md:1 prh'],
    },
    {
      name: '両方の文を残し、片方を写す',
      text: `版を上げる。\n${bad}${bad}`,
      want: ['a.md:2 prh'],
    },
  ].map(({ name, text, want }) => ({
    name: `衝突した箇所に、${name}`,
    base: { 'a.md': '元\n' },
    ours: writes('a.md', '版を上げる。\n'),
    theirs: [writes('a.md', bad)],
    resolve: writes('a.md', text),
    want,
  })),
  {
    name: '衝突せずに、両側の行が 1 つの長い文になる',
    base: { 'a.md': `短い\n${a(30)}\n${a(30)}\n${a(30)}\n短い\n` },
    ours: writes('a.md', `${a(5)}\n${a(30)}\n${a(30)}\n${a(30)}\n短い\n`),
    theirs: [writes('a.md', `短い\n${a(30)}\n${a(30)}\n${a(30)}\n${a(5)}\n`)],
    want: [`a.md:1-5 ${length}`],
  },
  ...[
    { name: 'そのまま', text: `${bad}\n${gap}${bad}`, want: [] },
    { name: '間に写す', text: `${bad}\n${gap}${bad}\n${bad}`, want: ['a.md:23 prh'] },
  ].map(({ name, text, want }) => ({
    name: `両側が別の場所に足した同じ文を、${name}`,
    base: { 'a.md': gap },
    ours: writes('a.md', `${bad}\n${gap}`),
    theirs: [writes('a.md', `${gap}${bad}`)],
    resolve: writes('a.md', text),
    want,
  })),
  {
    name: '両側に前からある文を写す',
    base: { 'a.md': `${bad}\n${gap}` },
    theirs: [writes('b.md', '短い\n')],
    resolve: writes('a.md', `${bad}\n${gap}${bad}`),
    want: ['a.md:21 prh'],
  },
  ...[
    { name: 'こちら', ours: renames('a.md', 'b.md'), theirs: writes('a.md', `${gap}${bad}`) },
    { name: '取り込む側', ours: writes('a.md', `${gap}${bad}`), theirs: renames('a.md', 'b.md') },
  ].flatMap(({ name, ours, theirs }) => [
    {
      name: `${name}だけが改名し、もう一方が文を足す`,
      base: { 'a.md': gap },
      ours,
      theirs: [theirs],
      want: [],
    },
    {
      name: `${name}だけが改名し、解消するときにも文を足す`,
      base: { 'a.md': gap },
      ours,
      theirs: [theirs],
      resolve: writes('b.md', `${gap}${bad}\n設定を行う。\n`),
      want: ['b.md:21 prh'],
    },
  ]),
  {
    name: '取り込む側が Markdown に改名する',
    base: { 'a.txt': `${gap}${bad}` },
    theirs: [renames('a.txt', 'a.md')],
    resolve: writes('a.md', `${gap}${bad}\n設定を行う。\n`),
    want: ['a.md:21 prh'],
  },
  {
    name: '取り込む側が足したファイルに文を足す',
    theirs: [writes('b.md', bad)],
    resolve: writes('b.md', `${bad}\n設定を行う。\n`),
    want: ['b.md:3 prh'],
  },
  {
    name: '解消するときにファイルを足す',
    theirs: [writes('b.md', bad)],
    resolve: writes('c.md', bad),
    want: ['c.md:1 prh'],
  },
  {
    name: '取り込む側だけが消したファイルを残す',
    base: { 'a.md': '元\n' },
    ours: writes('a.md', bad),
    theirs: [r => rmSync(join(r.root, 'a.md'))],
    resolve: writes('a.md', bad),
    want: [],
  },
  {
    name: '両側が足したファイル',
    ours: writes('a.md', '版を上げる。\n'),
    theirs: [writes('a.md', bad)],
    resolve: writes('a.md', `版を上げる。\n${bad}設定を行う。\n`),
    want: ['a.md:3 prh'],
  },
  // 次の 2 つは、docs/textlint.md に書いた例外
  {
    name: '衝突の印だけを消し、両側にある文が重複する',
    base: { 'a.md': `- 準備する。\n- ${bad}- 片付ける。\n` },
    ours: writes('a.md', `- 用意する。\n- ${bad}- しまう。\n`),
    theirs: [writes('a.md', `- 支度する。\n- ${bad}- 戻す。\n`)],
    resolve(r) {
      const text = readFileSync(join(r.root, 'a.md'), 'utf8').replace(/^[<=>]{7}.*\n/gm, '')
      assert.equal(text.split(bad).length, 3)
      r.write('a.md', text)
    },
    want: [],
  },
  {
    name: 'こちらが改名して大きく書き換えたファイルに、文を取り込む',
    base: { 'a.md': numbered('元', 1, 20) },
    ours(r) {
      rmSync(join(r.root, 'a.md'))
      r.write('b.md', numbered('新', 1, 9) + numbered('元', 10, 20))
    },
    theirs: [writes('a.md', numbered('元', 1, 11) + bad)],
    want: ['b.md:12 prh'],
  },
  {
    name: '2 つのブランチをまとめて取り込む',
    ours: writes('a.md', bad),
    theirs: [writes('b.md', bad), writes('c.md', bad)],
    resolve: writes('d.md', bad),
    want: ['d.md:1 prh'],
  },
]

test('マージのコミット', async t => {
  for (const mergeCase of mergeCases) {
    await t.test(mergeCase.name, () => {
      const repo = newRepo()
      startMerge(repo, mergeCase)
      const { status, found, stderr } = prose(repo.root, ['--staged'])
      assert.deepEqual(found, mergeCase.want, stderr)
      assert.equal(status, mergeCase.want.length > 0 ? 1 : 0, stderr)
    })
  }
  // linked worktree のフックには GIT_DIR が渡り、MERGE_HEAD は .git/worktrees の下にある
  for (const { name, text, want } of [
    { name: '取り込んだ文では止めない', text: '両方\n', want: undefined },
    { name: '解消するときに書いた文で止める', text: bad, want: /a\.md:1: / },
  ]) {
    await t.test(`linked worktree のフックで、${name}`, () => {
      const repo = newRepo()
      repo.write('a.md', '元\n')
      repo.commit()
      const tree = join(repo.root, 'tree')
      repo.git('worktree', 'add', '-q', '-b', 'work', tree)
      const inTree = (...args: string[]) => repo.git('-C', tree, ...args)
      writeFileSync(join(tree, 'a.md'), 'こちら\n')
      inTree('commit', '-q', '-a', '-m', 'x')
      repo.write('a.md', 'あちら\n')
      repo.write('b.md', bad)
      repo.git('add', 'a.md', 'b.md')
      repo.git('commit', '-q', '-m', 'x')
      assert.throws(() => inTree('merge', 'main'))
      writeFileSync(
        join(repo.root, '.git/hooks/pre-commit'),
        `#!/bin/sh\nexec bash '${join(here, 'run.sh')}' --staged\n`,
        { mode: 0o755 },
      )
      writeFileSync(join(tree, 'a.md'), text)
      inTree('add', '-A')
      const commit = () => inTree('commit', '-q', '-m', 'x')
      if (want) assert.throws(commit, want)
      else commit()
    })
  }
})

type ErrorCase = {
  name: string
  // 検査するディレクトリと環境変数を変えるときだけ返す
  setup: (repo: Repo) => { cwd?: string; env?: NodeJS.ProcessEnv } | void
  args?: string[]
  env?: NodeJS.ProcessEnv
  want: RegExp
}

// 0 件として通さず、終了コード 2 と理由で止める
const errorCases: ErrorCase[] = [
  {
    name: '比べるコミットがない',
    setup(r) {
      r.commit()
      r.git('branch', '-m', 'work')
    },
    want: /origin\/main・main\) がありません/,
  },
  {
    name: 'PROSE_BASE のコミットがない',
    setup: r => r.commit(),
    env: { PROSE_BASE: '0'.repeat(40) },
    want: /がありません/,
  },
  {
    name: 'merge-base がない',
    setup(r) {
      r.commit()
      r.git('switch', '-q', '--orphan', 'work')
      r.write('a.md', '短い\n')
      r.commit()
    },
    want: /merge-base がありません/,
  },
  {
    name: '浅い clone',
    setup(r) {
      r.commit()
      r.git('switch', '-q', '-c', 'work')
      r.write('a.md', over)
      r.commit()
      r.git('clone', '-q', '--depth', '1', '--no-single-branch', `file://${r.root}`, 'shallow')
      return { cwd: join(r.root, 'shallow') }
    },
    want: /merge-base がありません/,
  },
  {
    name: 'マージの衝突が残っている',
    setup(r) {
      r.write('a.md', '元\n')
      r.commit()
      r.git('switch', '-q', '-c', 'work')
      r.write('a.md', 'こちら\n')
      r.commit()
      r.git('switch', '-q', 'main')
      r.write('a.md', 'あちら\n')
      r.commit()
      r.git('switch', '-q', 'work')
      assert.throws(() => r.git('merge', 'main'))
    },
    args: ['--staged'],
    want: /衝突が残っている/,
  },
  ...[
    { name: '空', text: '', want: /取り込むコミットを読めない.*MERGE_HEAD/ },
    { name: '2 行目が壊れている', text: 'HEAD\n--all\n', want: /取り込むコミットを読めない/ },
    { name: 'コミットがない', text: `${'1'.repeat(40)}\n`, want: /bad object/ },
    { name: 'ファイルではない', text: undefined, want: /EISDIR/ },
  ].map(({ name, text, want }) => ({
    name: `MERGE_HEAD が読めない (${name})`,
    setup(r: Repo) {
      r.commit()
      if (text === undefined) mkdirSync(join(r.root, '.git/MERGE_HEAD'))
      else r.write('.git/MERGE_HEAD', text.replace('HEAD', r.git('rev-parse', 'HEAD').trim()))
    },
    args: ['--staged'],
    want,
  })),
  ...[[], ['--staged']].map(args => ({
    name: `変更前の内容を読めない (${args[0] ?? '引数なし'})`,
    setup(r: Repo) {
      r.write('a.md', over)
      r.commit()
      r.write('a.md', `${over}テストを流す\n`)
      r.git('add', '-A')
      // オブジェクトを消すと、先に実行する git diff も失敗する。変更前の内容を読む git cat-file だけを失敗させる
      const real = execFileSync('sh', ['-c', 'command -v git'], { env, encoding: 'utf8' }).trim()
      const bin = join(r.root, '.git/bin')
      mkdirSync(bin)
      writeFileSync(
        join(bin, 'git'),
        `#!/bin/sh
case "$1 $3" in
"cat-file :0:"*) ;;
"cat-file "*) echo "変更前の内容を読む git cat-file の失敗" >&2; exit 1 ;;
esac
exec '${real}' "$@"
`,
        { mode: 0o755 },
      )
      return { env: { PATH: `${bin}:${env.PATH}` } }
    },
    args,
    want: /変更前の内容を読む git cat-file の失敗/,
  })),
  { name: '知らない引数', setup: r => r.commit(), args: ['--al'], want: /--staged か --all/ },
  {
    name: '引数が 2 つ',
    setup: r => r.commit(),
    args: ['--staged', '--all'],
    want: /--staged か --all/,
  },
  ...[
    { name: 'UTF-16 (BOM あり)', bytes: Buffer.from(`\ufeff${over}`, 'utf16le') },
    { name: 'UTF-16 (BOM なし)', bytes: Buffer.from(over, 'utf16le') },
    { name: 'Shift_JIS', bytes: Buffer.from([0x82, 0xa0, 0x0a]) },
  ].flatMap(({ name, bytes }) =>
    ['--all', '--staged'].map(mode => ({
      name: `${name}、${mode}`,
      setup(r: Repo) {
        r.write('a.md', bytes)
        r.git('add', '-A')
      },
      args: [mode],
      want: /UTF-8 のテキストとして読めない.*a\.md/,
    })),
  ),
  {
    name: 'UTF-8 ではないファイルの名前に制御文字がある',
    setup(r) {
      r.write('改\n行\u001b.md', Buffer.from([0x82, 0xa0, 0x0a]))
      r.git('add', '-A')
    },
    args: ['--all'],
    want: /^prose: UTF-8 のテキストとして.*: 改\\n行\\u\{1b\}\.md$/m,
  },
  {
    name: 'textlint が壊れている',
    setup(r) {
      r.write('a.md', over)
      r.git('add', '-A')
      const key = execFileSync(
        'bash',
        ['-c', 'cat "$0/package.json" "$0/package-lock.json" | git hash-object --stdin', here],
        { encoding: 'utf8' },
      )
      mkdirSync(join(r.root, 'cache/deps', key.trim(), 'node_modules/textlint'), {
        recursive: true,
      })
      return { env: { PROSE_CACHE_DIR: join(r.root, 'cache') } }
    },
    args: ['--all'],
    want: /Cannot find module/,
  },
  {
    name: 'npm ci の失敗',
    setup: r => ({
      env: {
        PROSE_CACHE_DIR: join(r.root, 'cache'),
        npm_config_cache: join(r.root, 'npm'),
        npm_config_registry: 'http://127.0.0.1:9',
        npm_config_fetch_retries: '0',
      },
    }),
    args: ['--all'],
    want: /npm error/,
  },
  {
    name: 'npm ci の失敗のあと、一時ディレクトリも消せない',
    setup(r) {
      const bin = join(r.root, 'bin')
      mkdirSync(bin)
      writeFileSync(join(bin, 'rm'), '#!/bin/sh\necho "偽物の rm の失敗" >&2\nexit 1\n', {
        mode: 0o755,
      })
      return {
        env: {
          PATH: `${bin}:${env.PATH}`,
          PROSE_CACHE_DIR: join(r.root, 'cache'),
          npm_config_cache: join(r.root, 'npm'),
          npm_config_registry: 'http://127.0.0.1:9',
          npm_config_fetch_retries: '0',
        },
      }
    },
    args: ['--all'],
    want: /npm error[^]*偽物の rm の失敗/,
  },
  {
    name: 'HOME がない',
    setup: () => ({
      env: { HOME: undefined, XDG_CACHE_HOME: undefined, PROSE_CACHE_DIR: undefined },
    }),
    want: /HOME/,
  },
  {
    name: 'キャッシュを作れない',
    setup(r) {
      r.write('file', '')
      return { env: { PROSE_CACHE_DIR: join(r.root, 'file') } }
    },
    want: /^prose: .*\/repo-[^/]+\/file にキャッシュを作れません$/m,
  },
  {
    name: 'Node.js が TypeScript を実行できない',
    setup: r => r.commit(),
    env: { NODE_OPTIONS: '--no-strip-types' },
    want: /prose\.ts/,
  },
]

test('検査できないときは止める', async t => {
  for (const { name, setup, args, env: extra, want } of errorCases) {
    await t.test(name, () => {
      const repo = newRepo()
      const { cwd = repo.root, env = extra } = setup(repo) ?? {}
      const { status, stderr } = prose(cwd, args, env)
      assert.equal(status, 2, stderr)
      assert.match(stderr, want)
    })
  }
})

test('設定・辞書・スクリプトが壊れているときは止める', async t => {
  const cases: {
    name: string
    file: string
    text: string | ((source: string) => string) | undefined
    want: RegExp
  }[] = [
    {
      name: '設定のルールを読み込めない',
      file: '.textlintrc.json',
      text: '{ "rules": { "no-such-rule": true } }',
      want: /textlint-rule-no-such-rule/,
    },
    {
      name: '設定の rules が空',
      file: '.textlintrc.json',
      text: '{ "rules": {} }',
      want: /rules がないか、空/,
    },
    {
      name: '設定の rules の綴り違い',
      file: '.textlintrc.json',
      text: '{ "rule": { "prh": true } }',
      want: /rules がないか、空/,
    },
    { name: '辞書が空', file: 'prh.yml', text: '', want: /src is required/ },
    {
      name: '辞書の rules が空',
      file: 'prh.yml',
      text: 'version: 1\nrules: []\n',
      want: /rules がないか、空/,
    },
    {
      name: '辞書の rules の綴り違い',
      file: 'prh.yml',
      text: 'version: 1\nrule:\n  - expected: a\n    pattern: b\n',
      want: /rules がないか、空/,
    },
    {
      name: '辞書の pattern の綴り違い',
      file: 'prh.yml',
      text: 'version: 1\nrules:\n  - expected: a\n    regex: b\n',
      want: /pattern か patterns がありません/,
    },
    { name: '辞書がない', file: 'prh.yml', text: undefined, want: /ENOENT/ },
    { name: 'スクリプトの import 先がない', file: 'lines.ts', text: undefined, want: /lines\.ts/ },
    {
      name: 'スクリプトに Node.js が実行できない構文がある',
      file: 'lint.ts',
      text: 'enum A {}\n',
      want: /lint\.ts/,
    },
    {
      name: 'ルールの処理が例外を投げる',
      file: 'lint.ts',
      text: source =>
        source.replace('const collect = (node: TextBlock) => {', "$&\nthrow new Error('boom')"),
      want: /boom/,
    },
  ]
  const repo = newRepo()
  repo.write('a.md', '短い\n')
  repo.git('add', '-A')
  // PROSE_SHA だけを上げる PR と同じく、変更した Markdown がない
  const unchanged = newRepo()
  unchanged.commit()
  for (const [i, { name, file, text, want }] of cases.entries()) {
    await t.test(name, () => {
      const copy = join(work, `copy-${i}`)
      cpSync(here, copy, { recursive: true, filter: path => !path.endsWith('node_modules') })
      const path = join(copy, file)
      if (text === undefined) rmSync(path)
      else {
        const source = readFileSync(path, 'utf8')
        const broken = typeof text === 'string' ? text : text(source)
        assert.notEqual(broken, source)
        writeFileSync(path, broken)
      }
      for (const { root, args } of [
        { root: repo.root, args: ['--all'] },
        { root: unchanged.root, args: [] },
        { root: unchanged.root, args: ['--all'] },
      ]) {
        const { status, stderr } = prose(root, args, {}, copy)
        assert.equal(status, 2, stderr)
        assert.match(stderr, want)
      }
    })
  }
  await t.test('0 件の --staged では、辞書を読まない', () => {
    const copy = join(work, 'copy-staged')
    cpSync(here, copy, { recursive: true, filter: path => !path.endsWith('node_modules') })
    rmSync(join(copy, 'prh.yml'))
    const { status, stderr } = prose(unchanged.root, ['--staged'], {}, copy)
    assert.equal(status, 0, stderr)
  })
  for (const args of [[], ['--all'], ['--staged']]) {
    await t.test(`0 件で、壊れていない (${args[0] ?? '引数なし'})`, () => {
      const { status, stdout, stderr } = prose(unchanged.root, args)
      assert.equal(status, 0, stderr)
      assert.equal(stdout, 'prose: 0 ファイルを検査し、指摘は 0 件です\n')
    })
  }
})
