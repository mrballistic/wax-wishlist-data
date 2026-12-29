import { slugify } from '../extract/finalize.js'
import type { MarketRow } from '../types.js'
import { displayArtist } from '../uk/merge.js'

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
