// CI とフックから呼ばれるコマンドを、実行せずに読み取る
// 読めない書き方は「呼ばれていない」とみなす。限界は docs/repo-check.md

import { basename } from 'node:path'

// line は 1 始まり。body は key より深い行
type Entry = { key: string; value: string; body: string; line: number }
// 目標・スクリプト・タスクの名前から、実行するシェルのコマンドを引く。依存は make や mise run の呼び出しとして入れる
export type Runners = Record<'make' | 'script' | 'task', Map<string, string>>

const fold = (text: string) =>
  text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join(' ')

export function readYaml(text: string): Entry[] {
  const lines = text.split(/\r?\n/)
  const entries: Entry[] = []
  for (let i = 0; i < lines.length; i++) {
    const match = /^( *(?:- +)*)(["']?)([\w-]+)\2:(?: +(.*))?$/.exec(lines[i] ?? '')
    if (!match) continue
    const [, { length: column } = '', , key = '', rest = ''] = match
    let end = i + 1
    for (; end < lines.length; end++) {
      const [indent = '', item] = /^ *(- )?/.exec(lines[end] ?? '') ?? []
      const depth = item ? indent.length - 2 : indent.length
      if (lines[end]?.trim() && depth < column + (item ? 0 : 1)) break
    }
    const body = lines.slice(i + 1, end).join('\n')
    const first = rest.replace(/^#.*/, '')
    const quoted = /^(["'])(.*)\1 *(?:#.*)?$/.exec(first)
    const block = /^([|>])[-+\d]* *(?:#.*)?$/.exec(first)
    let value = ''
    if (block) value = block[1] === '|' ? body : fold(body)
    else if (quoted) value = quoted[2] ?? ''
    else if (first)
      value = `${first.replace(/ #.*/, '')} ${fold(body.replace(/^ *#.*/gm, ''))}`.trim()
    entries.push({ key, value, body, line: i + 1 })
    // 値の続きの行をキーとして読まない
    if (first) i = end - 1
  }
  return entries
}

export function readMakefile(text: string): Map<string, string> {
  const targets = new Map<string, string>()
  const add = (names: string[], command: string) => {
    for (const name of names) targets.set(name, `${targets.get(name) ?? ''}${command}\n`)
  }
  let current: string[] = []
  for (const line of text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    if (line.startsWith('\t')) {
      add(current, line.replace(/^\s*[@+-]*/, ''))
      continue
    }
    const rule = /^([^:=#\s][^:=#]*)::?(?!=)([^#;]*)(?:;(.*))?/.exec(line)
    if (!rule) continue
    current = (rule[1] ?? '').trim().split(/\s+/)
    add(current, `make ${rule[2]}\n${rule[3] ?? ''}`)
  }
  return targets
}

export function parseJson(path: string, text: string): unknown {
  try {
    return JSON.parse(text || '{}')
  } catch (error) {
    throw new Error(
      `${path}: JSON として読めません: ${error instanceof Error ? error.message : error}`,
    )
  }
}

export function toMap(value: unknown, message: string): Map<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(message)
  return new Map(Object.entries(value))
}

export function readPackageJson(path: string, text: string): Map<string, string> {
  const root = toMap(parseJson(path, text), `${path}: オブジェクトではありません`)
  const message = `${path}: scripts は {"名前": "コマンド"} の形で書いてください`
  const scripts = new Map<string, string>()
  for (const [name, command] of toMap(root.get('scripts') ?? {}, message)) {
    if (typeof command !== 'string') throw new Error(message)
    scripts.set(name, command)
  }
  return scripts
}

const tomlString = String.raw`'''[\s\S]*?'''|"""[\s\S]*?"""|'[^'\n]*'|"(?:\\.|[^"\\\n])*"`

export function readMiseToml(text: string): Map<string, string> {
  // 1 つの正規表現で配列全体に当てると、読めない要素があったときに終わらなくなるので、1 つずつ読む
  const strings = (section: string, key: string): string[] => {
    const assignment = new RegExp(`^${key}\\s*=\\s*(\\[?)`, 'm').exec(section)
    if (!assignment) return []
    const found: string[] = []
    const rest = section.slice(assignment.index + assignment[0].length)
    for (const [, string] of rest.matchAll(new RegExp(`(${tomlString})|#.*|[\\s,]+`, 'gy'))) {
      if (string) {
        const body = string.replace(/^('''|"""|'|")([\s\S]*)\1$/, '$2')
        found.push(string.startsWith('"') ? body.replace(/\\(["\\])/g, '$1') : body)
      }
      if (!assignment[1]) break
    }
    return found
  }
  const sections = text.split(/^\[([\w."':-]+)\][ \t]*(?:#.*)?$/m)
  const tasks = new Map<string, string>()
  for (let i = 1; i < sections.length; i += 2) {
    const name = /^tasks\.(["']?)(.+)\1$/.exec(sections[i] ?? '')?.[2]
    const section = sections[i + 1] ?? ''
    if (name === undefined) continue
    const depends = strings(section, 'depends').map(task => `mise run ${task}`)
    tasks.set(name, [...depends, ...strings(section, 'run')].join('\n'))
  }
  return tasks
}

const unquoted =
  /((?<![^\s;&|(])#.*|[^\S\n]+)|(?<!<)<<-?[ \t]*(["']?)([\w-]+)\2|[$<>]\(|\\.|'[^']*'|[^\s;&|()'"\\$<>#]+|[\s\S]/y
const quoted = /\$\(|\\[\s\S]|[^"\\$]+|[\s\S]/y

// $(...) の中は別のコマンドとして読み、外側では $ という語にする。Makefile の変数の $(RUN) も同じに読む
function splitCommands(text: string): string[][] {
  const source = text.replace(/\\\r?\n/g, ' ').replace(/\$[({]MAKE[)}]/g, 'make')
  const commands: string[][] = []
  // words の最後は読みかけの語
  const open = (isArray = false) => ({ isArray, inQuotes: false, words: [''] })
  const close = ({ isArray, words }: ReturnType<typeof open>) => {
    if (!isArray) commands.push(words.filter(Boolean))
  }
  let scope = open()
  const outer: (typeof scope)[] = []
  let heredocEnds: string[] = []

  for (let position = 0; position < source.length;) {
    const pattern = scope.inQuotes ? quoted : unquoted
    pattern.lastIndex = position
    const [token = '', blank, , heredoc] = pattern.exec(source) ?? []
    position = pattern.lastIndex

    if (token === '"') scope.inQuotes = !scope.inQuotes
    else if (blank) scope.words.push('')
    else if (heredoc) heredocEnds.push(heredoc)
    else if (!scope.inQuotes && /^[;&|()\n]$/.test(token)) {
      const isArray = token === '(' && /^\w+\+?=$/.test(scope.words.at(-1) ?? '')
      // 対になる括弧のない ) は case のパターンなので、コマンドとして残さない
      if (!isArray && (token !== ')' || outer.length > 0)) close(scope)
      if (!isArray) scope.words = ['']
      if (token === '(') {
        outer.push(scope)
        scope = open(isArray)
      }
      if (token === ')') scope = outer.pop() ?? scope
      if (token !== '\n') continue
      for (const name of heredocEnds) {
        const end = new RegExp(`^[ \\t]*${name}[ \\t]*$`, 'gm')
        end.lastIndex = position
        if (end.test(source)) position = end.lastIndex
      }
      heredocEnds = []
    } else {
      const substitutes = token === '$(' || (!scope.inQuotes && /^[<>]\($/.test(token))
      scope.words.push(`${scope.words.pop()}${substitutes ? '$' : token.replace(/'/g, '')}`)
      if (!substitutes) continue
      outer.push(scope)
      scope = open()
    }
  }
  for (const unclosed of [...outer, scope]) close(unclosed)
  return commands
}

// 大文字の名前と数は、env -u NAME や xargs -n 1 のようなオプションの値
const prefix =
  /^(?:if|then|else|elif|while|until|do|!|\{|time|exec|env|nice|xargs|npx|\$+|-.*|\d+|[A-Z][A-Z\d_]*|\w+=.*)$/

// シェルのコマンドから呼ばれるものを、make・pnpm・mise の先までたどって「名前 引数...」の形で返す
// 目標の名前が変数なら、matrix の値をすべて当てはめる
export function calledCommands(
  text: string,
  runners: Runners,
  matrix: string[] = [],
  seen = new Set<string>(),
): string[] {
  const follow = (kind: keyof Runners, names: string[]) =>
    names
      .flatMap(name => (name.includes('$') ? matrix : [name]))
      .flatMap(name => {
        const next = runners[kind].get(name)
        if (next === undefined || seen.has(`${kind} ${name}`)) return []
        seen.add(`${kind} ${name}`)
        return calledCommands(next, runners, [], seen)
      })

  const read = (words: string[]): string[] => {
    const start = words.findIndex(word => !prefix.test(word))
    if (start < 0) return []
    const [head = '', ...args] = words.slice(start)
    const name = basename(head)
    const operands = args.filter(arg => !arg.startsWith('-'))
    const [command = '', target = ''] = operands
    const afterCommand = args.slice(args.indexOf(command) + 1)
    switch (name) {
      case 'make':
        // ほかの Makefile は読まない
        if (args.some(arg => /^(?:-C|-f|--directory|--file|--makefile)/.test(arg))) return []
        return follow('make', operands)
      case 'mise':
        if (command === 'run' || command === 'r') return follow('task', [target])
        if (command !== 'exec' && command !== 'x') return []
        return read(afterCommand.slice(afterCommand.indexOf('--') + 1))
      case 'pnpm':
      case 'npm':
        if (command === 'exec') return read(afterCommand)
        return follow('script', [command === 'run' ? target : command])
    }
    if (/^(?:--?version|version|-V|--help|-h)$/.test(args[0] ?? '')) return []
    return [[name, ...args].join(' ')]
  }
  return splitCommands(text).flatMap(read)
}
