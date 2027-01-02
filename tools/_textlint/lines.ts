import type { TxtNodeRange } from '@textlint/ast-node-types'

// 1 始まりの行番号で、両端を含む
export type LineRange = { first: number; last: number }
export type Sentence = { text: string; lines: LineRange }
// sentence は指摘を含む文、offset は sentence.text の先頭から数えた指摘の位置
export type SentenceFinding = { ruleId: string; offset: number; sentence: Sentence }
export type ChangedRange = LineRange & { joined?: true }

// git diff -U0 のハンク見出しから、新しい側で変わった範囲を返す
// 削除だけのハンクでは行が残らないので、つながった 2 行の組を { first: 直前の行, last: 直後の行, joined: true } で表す
export function changedRanges(patch: string): ChangedRange[] {
  const ranges: ChangedRange[] = []
  for (const [, start, count] of patch.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const first = Number(start)
    const length = count === undefined ? 1 : Number(count)
    ranges.push(
      length === 0 ? { first, last: first + 1, joined: true } : { first, last: first + length - 1 },
    )
  }
  return ranges
}

// 複数行にわたる文は、途中の 1 行だけが変わっても対象にする
// 行の削除は、削除した箇所をまたぐ文だけを対象にする
export function touches(sentence: LineRange, ranges: readonly ChangedRange[]): boolean {
  return ranges.some(r =>
    r.joined
      ? sentence.first <= r.first && r.last <= sentence.last
      : sentence.first <= r.last && r.first <= sentence.last,
  )
}

// 字下げは文に含めない。リストの階層だけを変えたときに、文を変えたとみなさないため
// 改行の前後の空白を 1 つの正規表現で除くと、改行のない長い空白で時間が長さの 2 乗になる
export function normalize(text: string): string {
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
    .join('\n')
}

// 変わった範囲の文の指摘のうち、変更前の同じ文に同じ指摘がないものを返す
export function addedFindings<T extends SentenceFinding>(
  findings: readonly T[],
  before: readonly SentenceFinding[],
  ranges: readonly ChangedRange[],
): T[] {
  const keyOf = ({ ruleId, offset, sentence }: SentenceFinding) =>
    JSON.stringify([ruleId, offset, sentence.text])
  const rest = new Map<string, number>()
  for (const finding of before) rest.set(keyOf(finding), (rest.get(keyOf(finding)) ?? 0) + 1)
  const takeBefore = (finding: T): boolean => {
    const count = rest.get(keyOf(finding)) ?? 0
    if (count > 0) rest.set(keyOf(finding), count - 1)
    return count > 0
  }
  const isTouched = ({ sentence }: T) => touches(sentence.lines, ranges)
  // 同じ文を写して増やしたときに写した側を指摘するため、変えていない行の指摘を先に対応づける
  for (const finding of findings) if (!isTouched(finding)) takeBefore(finding)
  return findings.filter(finding => isTouched(finding) && !takeBefore(finding))
}

// 文字の範囲 [start, end) がかかる行。前後の空白と改行は、隣の行まで対象にしないよう除く
export function lineRange(text: string, [start, end]: TxtNodeRange): LineRange {
  const body = text.slice(start, end)
  const from = start + (body.length - body.trimStart().length)
  const to = Math.max(from, start + body.trimEnd().length - 1)
  const lineAt = (offset: number) => text.slice(0, offset).split('\n').length
  return { first: lineAt(from), last: lineAt(to) }
}
