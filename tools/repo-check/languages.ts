import { basename, extname } from 'node:path'

// value は、呼び出しとみなすコマンドの先頭の正規表現
export const tools = {
  gofmt: 'gofmt|go fmt',
  'golangci-lint': 'golangci-lint(?: .+)? run',
  oxlint: 'oxlint',
  oxfmt: 'oxfmt',
  tsc: 'tsc|vue-tsc|vize check',
  // tsc は .vue を検査しない
  'vue-tsc': 'vue-tsc|vize check',
  shellcheck: 'shellcheck',
  shfmt: 'shfmt',
  actionlint: 'actionlint',
  'ruff check': 'ruff check',
  'ruff format': 'ruff format',
}
export type Tool = keyof typeof tools
export type Language = { name: string; extensions: string[]; tools: Tool[] }

const workflow: Language = {
  name: 'ワークフロー',
  extensions: ['.yml', '.yaml'],
  tools: ['actionlint'],
}
const languages: Language[] = [
  { name: 'Go', extensions: ['.go'], tools: ['gofmt', 'golangci-lint'] },
  {
    name: 'TypeScript',
    extensions: ['.ts', '.tsx', '.mts', '.cts'],
    tools: ['oxlint', 'oxfmt', 'tsc'],
  },
  { name: 'Vue', extensions: ['.vue'], tools: ['oxlint', 'oxfmt', 'vue-tsc'] },
  { name: 'シェル', extensions: ['.sh', '.bash'], tools: ['shellcheck', 'shfmt'] },
  { name: 'Python', extensions: ['.py', '.pyi'], tools: ['ruff check', 'ruff format'] },
]

const words = (...lines: string[]) => new Set(lines.flatMap(line => line.split(' ')))

const uncheckedExtensions = words(
  // プログラムではない
  '.png .jpg .jpeg .gif .svg .webp .ico .pdf .clip .stl',
  '.md .txt .csv .json .jsonc .yml .yaml .toml .lock .mod .sum .example',
  // どのリポジトリにも lint を入れていない
  '.html .css .sql .dockerfile',
)
const uncheckedNames = words(
  // プログラムではない
  'LICENSE CODEOWNERS .gitattributes .gitmodules .gitkeep .git-blame-ignore-revs',
  '.gitignore .dockerignore .npmignore .prettierignore .eslintignore',
  '.editorconfig .npmrc .shellcheckrc',
  '.tool-versions .node-version .nvmrc .python-version',
  // どのリポジトリにも lint を入れていない
  'Makefile Dockerfile',
)

// .github から写したもので、lint は .github で検査している
// ずれは、public のリポジトリなら copied-scripts.yml で検査し、private なら手元で見る (docs/textlint.md)
const copied = ['tools/spell.sh', 'tools/prose.sh']

export const isWorkflow = (path: string) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)

export function classify(path: string): Language | 'javascript' | 'unchecked' | 'unknown' {
  const extension = extname(path).toLowerCase()
  if (['.js', '.mjs', '.cjs', '.jsx'].includes(extension)) return 'javascript'
  if (copied.includes(path)) return 'unchecked'
  if (isWorkflow(path)) return workflow
  const language = languages.find(({ extensions }) => extensions.includes(extension))
  if (language) return language
  const unchecked = extension
    ? uncheckedExtensions.has(extension)
    : uncheckedNames.has(basename(path))
  return unchecked ? 'unchecked' : 'unknown'
}
