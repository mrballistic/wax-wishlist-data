/**
 * The numbers that make two titles different records: "Vol. 4" isn't "Vol. 3",
 * nor "Part One" "Part Two". Years, disc counts ("2xLP") and sizes (`7"`)
 * aren't such numbers.
 */

const WORDS =
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
    ' ',
  )
const ROMAN = '(?=[ivx])x{0,3}(?:ix|iv|v?i{0,3})'
/** Up to two digits, and not the start of "2xLP", `7"`, "25th" or "12.5". */
const DIGITS = `\\d{1,2}(?!\\d|\\s?(?:x|lps?|cds?|eps?|inch|g|st|nd|rd|th)\\b|\\s?x\\s?(?:\\d|lp|cd)|\\s?["”″]|['’]{2}|\\.\\d)`
const NUMBER = `(?:${DIGITS}|(?:${ROMAN}|${WORDS.join('|')})(?![\\p{L}\\d'’]))`
const KINDS = {
  volume: 'volumes?|vols?|no|nos|number|#',
  // "Part 1 & Act 2" on one list is "Pt 1 & 2" on another.
  part: 'parts?|pts?|acts?|chapters?|book|episode',
  disc: 'dis[ck]s?|cd|lp|set|side',
} as const
type Kind = keyof typeof KINDS | 'bare'

const LISTED = Object.entries(KINDS).map(([kind, words]) => ({
  kind: kind as Kind,
  pattern: new RegExp(
    `(?<![\\p{L}\\d])(?:${words})[.:]?\\s*#?\\s*(${NUMBER}(?:(?:\\s*(?:,|&|\\+|\\band\\b)\\s*|[-–])${NUMBER})*)`,
    'giu',
  ),
}))
const EACH = new RegExp(`(?<![\\p{L}\\d])${NUMBER}`, 'giu')
/** "White Gloves ii", "Greatest Hits 2": a number that ends a title, or a part of one. */
const BARE = new RegExp(`[^\\d\\s]\\s+(${DIGITS}|(?=[ivx]{2})${ROMAN})\\s*$`, 'iu')

export function numberValue(s: string): number {
  if (/^\d+$/.test(s)) return Number(s)
  const word = WORDS.indexOf(s.toLowerCase())
  if (word >= 0) return word + 1
  const digits = [...s.toLowerCase()].map((c) => ({ i: 1, v: 5, x: 10 })[c] ?? 0)
  return digits.reduce((sum, n, i) => sum + (n < (digits[i + 1] ?? 0) ? -n : n), 0)
}

export function seriesNumbers(title: string): Map<Kind, Set<number>> {
  const found = new Map<Kind, Set<number>>()
  const add = (kind: Kind, n: number): void => {
    found.set(kind, (found.get(kind) ?? new Set()).add(n))
  }
  let rest = title.normalize('NFKC')
  for (const { kind, pattern } of LISTED) {
    rest = rest.replace(pattern, (_, list: string) => {
      const numbers = [...list.matchAll(EACH)].map(([n]) => numberValue(n))
      const range = /^\S+[-–]\S+$/.test(list) && numbers.length === 2
      const [from = 0, to = 0] = numbers
      if (range && from < to) for (let n = from; n <= to; n++) add(kind, n)
      else for (const n of numbers) add(kind, n)
      return ' | '
    })
  }
  for (const part of rest.split(/[|:()[\]]|\s[-–—/]\s|\s\/|\/\s/)) {
    const n = BARE.exec(part)?.[1]
    // "Live in Paris 85" is a year.
    if (n && numberValue(n) < 40) add('bare', numberValue(n))
  }
  return found
}

const all = (m: Map<Kind, Set<number>>): Set<number> =>
  new Set([...m.values()].flatMap((s) => [...s]))
const same = (a: Set<number>, b: Set<number>): boolean =>
  a.size === b.size && [...a].every((n) => b.has(n))

/**
 * How two titles' numbers compare: `same` (or neither has any), `differ`
 * (they can't be one record), or `one-sided` (one list left a number out, or
 * they are two records: for a person to say).
 */
export function compareNumbers(a: string, b: string): 'same' | 'differ' | 'one-sided' {
  const [x, y] = [seriesNumbers(a), seriesNumbers(b)]
  const [xs, ys] = [all(x), all(y)]
  if (same(xs, ys)) return 'same'
  if (xs.size === 0 || ys.size === 0) return 'one-sided'
  const shared = [...x.keys()].filter((kind) => y.has(kind))
  const agree = (kind: Kind): boolean => same(x.get(kind) ?? new Set(), y.get(kind) ?? new Set())
  if (shared.length > 0) return shared.every(agree) ? 'one-sided' : 'differ'
  return [...xs].some((n) => ys.has(n)) ? 'one-sided' : 'differ'
}
