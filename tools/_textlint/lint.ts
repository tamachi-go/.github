import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  ASTNodeTypes,
  TxtHeaderNode,
  TxtHtmlNode,
  TxtLinkNode,
  TxtNode,
  TxtNodeRange,
  TxtParagraphNode,
  TxtTableCellNode,
} from '@textlint/ast-node-types'
import type {
  TextlintPluginCreator,
  TextlintRuleContext,
  TextlintRuleModule,
  TextlintRuleOptions,
  TextlintRuleReporter,
} from '@textlint/types'
import { type LineRange, lineRange, type Sentence } from './lines.ts'

type Syntax = typeof ASTNodeTypes
type TextlintConfig = {
  rules?: {
    prh?: { rulePaths?: string[] }
    [ruleId: string]: TextlintRuleOptions | boolean | undefined
  }
}

// first・last は指摘の行、sentence は指摘を含む文
export type Finding = LineRange & { ruleId: string; message: string; sentence: Sentence }
export type ProseLinter = (text: string) => Promise<{ findings: Finding[]; sentences: Sentence[] }>

const here = dirname(fileURLToPath(import.meta.url))
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u

const isHtml = (node: TxtNode, { Html }: Syntax): node is TxtHtmlNode => node.type === Html
const isBreak = (node: TxtNode, syntax: Syntax) =>
  node.type === syntax.Break || (isHtml(node, syntax) && /^<br\s*\/?>$/i.test(node.value))
const linterOf = (rule: TextlintRuleModule): TextlintRuleReporter =>
  typeof rule === 'function' ? rule : rule.linter

type PhrasingContent = TxtParagraphNode['children'][number]
type StaticPhrasingContent = TxtLinkNode['children'][number]
type TextBlock = TxtParagraphNode | TxtHeaderNode | TxtTableCellNode
type BlockPart = Pick<TextBlock, 'children' | 'range' | 'loc' | 'raw'>

// sentence-length と sentence-splitter は <br> と強制改行 (行末の空白 2 つや \) を文の区切りとみなさず、句点のない文をつなげるため、そこで段落を分ける
function splitAtBreaks(node: TextBlock, syntax: Syntax): BlockPart[] {
  let part: TextBlock['children'][number][] = []
  const parts = [part]
  for (const child of node.children) {
    if (isBreak(child, syntax)) parts.push((part = []))
    else part.push(child)
  }
  return parts.flatMap(children => {
    const first = children[0]
    const last = children.at(-1)
    if (!first || !last) return []
    const range: TxtNodeRange = [first.range[0], last.range[1]]
    const loc = { start: first.loc.start, end: last.loc.end }
    const raw = node.raw.slice(range[0] - node.range[0], range[1] - node.range[0])
    return [{ children, range, loc, raw }]
  })
}

// 長さを 1 字と数えるものを置き換える文字。URL を 1 字に縮める .textlintrc.json の skipPatterns が、前の URL の続きとみなさないよう、ASCII 以外にする
const oneCharacter = '…'

// インラインコードと [文字](URL) の URL を 1 字にする。そのまま書いた URL は skipPatterns が先頭の h だけを残す
function shorten(node: PhrasingContent): PhrasingContent {
  if (node.type !== 'Link' && node.type !== 'LinkReference') return shortenStatic(node)
  const children = node.children.map(shortenStatic)
  if (node.type === 'LinkReference' || !node.raw.startsWith('[')) return { ...node, children }
  const { end } = node.loc
  const url: StaticPhrasingContent = {
    type: 'Str',
    value: oneCharacter,
    raw: oneCharacter,
    range: [node.range[1], node.range[1]],
    loc: { start: end, end },
  }
  return { ...node, children: [...children, url] }
}

function shortenStatic(node: StaticPhrasingContent): StaticPhrasingContent {
  switch (node.type) {
    case 'Code':
      return { ...node, value: oneCharacter }
    case 'Emphasis':
    case 'Strong':
    case 'Delete':
      return { ...node, children: node.children.map(shorten) }
    default:
      return node
  }
}

type Report = TextlintRuleContext['report']

// Object.create は any を返すので、ここで型を付ける
const withOverrides = (
  context: TextlintRuleContext,
  overrides: PropertyDescriptorMap,
): TextlintRuleContext => Object.create(context, overrides)

function perLine(rule: TextlintRuleModule): TextlintRuleReporter {
  return (context, options) => {
    const report: Report = (node, { message }) => {
      const [, count, max] = /length\((\d+).* length of (\d+)\./.exec(message) ?? []
      if (!count || !max) throw new Error(`sentence-length の指摘を読めません: ${message}`)
      const translated = `${count} 字の文です。文を分けるか箇条書きにして、${max} 字以内にしてください`
      context.report(node, new context.RuleError(translated))
    }
    const handlers = linterOf(rule)(withOverrides(context, { report: { value: report } }), options)
    const { Paragraph } = context.Syntax
    const check = handlers[Paragraph]
    if (!check) throw new Error('sentence-length が段落を検査しません')
    return {
      ...handlers,
      [Paragraph](node: TxtParagraphNode) {
        for (const part of splitAtBreaks(node, context.Syntax))
          check({ ...node, parent: node.parent, ...part, children: part.children.map(shorten) })
      },
    }
  }
}

// prh には文字列の前後に何があるかが渡らないので、先頭と末尾に印を付けて辞書で見分けられるようにする。印の意味は prh.yml に書いてある
function markAround(rule: TextlintRuleModule): TextlintRuleReporter {
  return (context, options) => {
    const { Code, Paragraph, Header, TableCell } = context.Syntax
    const containers: string[] = [Paragraph, Header, TableCell]
    // 直前 (-1) か直後 (1) の印
    const mark = (node: TxtNode, step: -1 | 1): string => {
      const { parent } = node
      if (!parent) return ''
      const next = parent.children[parent.children.findIndex(child => child === node) + step]
      if (next) return next.type === Code ? '`' : isBreak(next, context.Syntax) ? '。' : ''
      return containers.includes(parent.type) ? '。' : mark(parent, step)
    }
    const getSource = (node: TxtNode) => mark(node, -1) + context.getSource(node) + mark(node, 1)
    const report: Report = (node, { message, index }) => {
      const length = message.indexOf(' => ')
      if (index === undefined || length < 0) throw new Error(`prh の指摘を読めません: ${message}`)
      const start = index - mark(node, -1).length
      const padding = context.locator.range([start, start + length])
      context.report(node, new context.RuleError(message, { padding }))
    }
    const overrides = { getSource: { value: getSource }, report: { value: report } }
    return linterOf(rule)(withOverrides(context, overrides), options)
  }
}

const wrappers: Partial<Record<string, (rule: TextlintRuleModule) => TextlintRuleReporter>> = {
  'sentence-length': perLine,
  prh: markAround,
}

// 絵文字を途中で切らないよう、コードポイントに分ける
const characters = (text: string) => [...text]
const headLength = 20
const aroundLength = 10

// 同じ行の同じ指摘を区別できるよう、長さの指摘なら文の先頭、ほかは前後の文字を付ける
// 途中で折り返した文は前後の行も要るので、文と行の広いほうから取る
function excerpt(
  text: string,
  ruleId: string,
  [start, end]: TxtNodeRange,
  sentence: TxtNodeRange,
): string {
  if (ruleId === 'sentence-length')
    return `「${characters(text.slice(start, end)).slice(0, headLength).join('')}…」`
  const lineEnd = text.indexOf('\n', end)
  const from = Math.min(text.lastIndexOf('\n', start) + 1, sentence[0])
  const to = Math.max(lineEnd < 0 ? text.length : lineEnd, sentence[1])
  const before = characters(text.slice(from, start).trimStart())
  const after = characters(text.slice(end, to).trimEnd())
  return [
    '「',
    before.length > aroundLength ? '…' : '',
    ...before.slice(-aroundLength),
    `【${text.slice(start, end)}】`,
    ...after.slice(0, aroundLength),
    after.length > aroundLength ? '…' : '',
    '」',
  ].join('')
}

// sentence-splitter の公開する型は、古い @textlint/ast-node-types を参照していて textlint のノードと合わない
type SplitAST = (block: BlockPart) => {
  children: { type: string; range: TxtNodeRange }[]
}

// 何も指摘せず、文の範囲を ranges に集めるルール
function collectSentences(splitAST: SplitAST, ranges: TxtNodeRange[]): TextlintRuleReporter {
  return ({ Syntax }) => {
    const collect = (node: TextBlock) => {
      for (const part of splitAtBreaks(node, Syntax)) {
        ranges.push(
          ...splitAST(part)
            .children.filter(({ type }) => type === 'Sentence')
            .map(({ range }) => range),
        )
      }
    }
    return {
      [Syntax.Paragraph]: collect,
      [Syntax.Header]: collect,
      [Syntax.TableCell]: collect,
    }
  }
}

// prh は rules がなければ何も指摘せず、pattern がなければ expected をパターンにする。どちらも綴りを誤ると黙って 0 件になる
function checkDictionary(prh: typeof import('prh'), path: string): void {
  const { rules } = prh.fromYAMLFilePath(path)
  if (!rules?.length) throw new Error(`${path} に rules がないか、空です`)
  const broken = rules.find(({ raw }) => !raw.pattern && !raw.patterns)
  if (broken) throw new Error(`${path} の「${broken.expected}」に pattern か patterns がありません`)
}

// textlint の loadTextlintrc は設定を読めないとルールなしで続けて 0 件になるので、設定とルールを自分で読む
export function createProseLinter(modulesDir: string): ProseLinter {
  const require = createRequire(join(modulesDir, 'package.json'))
  // require の結果は any なので、読み込む箇所で型を付ける。型検査にも同じ package-lock.json のバージョンを使う
  const load = <T>(name: string): T => {
    const module: T & { default?: T } = require(name)
    return module.default ?? module
  }
  const { createLinter }: typeof import('textlint') = require('textlint')
  const {
    TextlintKernelDescriptor,
  }: typeof import('@textlint/kernel') = require('@textlint/kernel')
  const configPath = join(here, '.textlintrc.json')
  const config: TextlintConfig = JSON.parse(readFileSync(configPath, 'utf8'))
  const rules = config.rules ?? {}
  if (Object.keys(rules).length === 0) throw new Error(`${configPath} に rules がないか、空です`)
  // ルールが使うものと同じバージョンを読む
  const requireFrom = (name: string) => createRequire(require.resolve(name))
  for (const path of rules.prh?.rulePaths ?? []) {
    const prh: typeof import('prh') = requireFrom('textlint-rule-prh')('prh')
    checkDictionary(prh, join(here, path))
  }
  const { splitAST }: { splitAST: SplitAST } = requireFrom('textlint-rule-sentence-length')(
    'sentence-splitter',
  )
  const ranges: TxtNodeRange[] = []
  const linter = createLinter({
    descriptor: new TextlintKernelDescriptor({
      configBaseDir: here,
      rules: [
        ...Object.entries(rules).map(([ruleId, options]) => {
          const rule = load<TextlintRuleModule>(`textlint-rule-${ruleId}`)
          return { ruleId, rule: wrappers[ruleId]?.(rule) ?? rule, options }
        }),
        { ruleId: 'sentences', rule: collectSentences(splitAST, ranges) },
      ],
      filterRules: [],
      plugins: [
        {
          pluginId: 'markdown',
          plugin: load<TextlintPluginCreator>('@textlint/textlint-plugin-markdown'),
        },
      ],
    }),
  })

  // 変更した行と重なるかは、指摘の行ではなく、指摘を含む文の行で決める
  return async text => {
    ranges.length = 0
    const { messages } = await linter.lintText(text, 'text.md')
    // 字下げは文に含めない。リストの階層だけを変えたときに、文を変えたとみなさないため
    const sentenceOf = (range: TxtNodeRange): Sentence => ({
      text: text
        .slice(...range)
        .trim()
        .replace(/\s*\n\s*/g, '\n'),
      lines: lineRange(text, range),
    })
    const sentences = ranges.map(range => ({ range, sentence: sentenceOf(range) }))
    const findings = messages
      // 100 字は日本語の文の目安なので、英語だけの文には当てはめない
      .filter(
        ({ ruleId, range }) => ruleId !== 'sentence-length' || japanese.test(text.slice(...range)),
      )
      .map(({ ruleId, message, range }) => {
        const found = sentences.find(
          ({ range: [start, end] }) => start <= range[0] && range[0] < end,
        )
        return {
          ruleId,
          message: `${message} ${excerpt(text, ruleId, range, found?.range ?? range)}`,
          ...lineRange(text, range),
          sentence: found?.sentence ?? sentenceOf(range),
        }
      })
    return { findings, sentences: sentences.map(({ sentence }) => sentence) }
  }
}
