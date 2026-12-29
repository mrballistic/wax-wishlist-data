import { slugify } from '../extract/finalize.js'
import type { MarketRow } from '../types.js'
import { displayArtist, scorePair, ukRowKey } from '../uk/merge.js'

/** Stable key for a market row, used by the overrides, the id map and reports. */
export const marketRowKey = (row: MarketRow): string => ukRowKey(row)

/** Artist and title as an id has them: the same for every format of a record. */
export const recordSlug = (row: Pick<MarketRow, 'artist' | 'title'>): string =>
  slugify(`${displayArtist(row.artist)} ${row.title}`)

/** Share of a saved list's rows a revision may drop (scripts/extract/gate.ts allows the US list the same). */
export const MAX_DROPPED_SHARE = 0.15

/**
 * The saved rows a revision no longer has. Rows are told apart by artist and
 * title, so a corrected format isn't a drop, but one of two formats going is.
 */
export function droppedRows(saved: MarketRow[], next: MarketRow[]): MarketRow[] {
  const left = new Map<string, number>()
  for (const row of next) left.set(recordSlug(row), (left.get(recordSlug(row)) ?? 0) + 1)
  return saved.filter((row) => {
    const slug = recordSlug(row)
    const n = left.get(slug) ?? 0
    left.set(slug, n - 1)
    return n <= 0
  })
}

/**
 * Rows whose key changed because the list corrected their format: old key →
 * new key. A row that is gone goes to a new row with the same artist and
 * title, the one on the same kind of disc first when a title has several.
 */
export function correctedKeys(saved: MarketRow[], next: MarketRow[]): Map<string, string> {
  const byKey = (rows: MarketRow[]): Map<string, MarketRow> =>
    new Map(rows.map((row) => [marketRowKey(row), row]))
  const [before, after] = [byKey(saved), byKey(next)]
  const fresh = [...after].filter(([key]) => !before.has(key))
  const pairs = [...before]
    .filter(([key]) => !after.has(key))
    .flatMap(([from, old]) =>
      fresh
        .filter(([, row]) => recordSlug(row) === recordSlug(old))
        .map(([to, row]) => ({ from, to, score: scorePair(row, old).score })),
    )
    .sort((a, b) => b.score - a.score)
  const corrected = new Map<string, string>()
  const taken = new Set<string>()
  for (const { from, to } of pairs) {
    if (corrected.has(from) || taken.has(to)) continue
    corrected.set(from, to)
    taken.add(to)
  }
  return corrected
}
