import { slugify } from '../extract/finalize.js'
import {
  type Extra,
  type MarketList,
  type MarketOverrides,
  type MarketRow,
  NOT_EXCLUSIVE,
  type Release,
} from '../types.js'
import { displayArtist, matchUk, scorePair, ukRowKey } from '../uk/merge.js'

import type { SkippedRow } from './adapter.js'
import { orderMarkets } from './stamp.js'

/** Stable key for a market row, used by the overrides, the id map and reports. */
export const marketRowKey = (row: MarketRow): string => ukRowKey(row)

export interface MarketInput {
  list: MarketList
  overrides: MarketOverrides
}

export interface MarketMatch {
  key: string
  row: MarketRow
  releaseId: string
  score: number
}

export interface MarketExtra {
  key: string
  row: MarketRow
  id: string
  /** Not in extras.json before this merge. */
  isNew: boolean
}

export interface NearMiss {
  key: string
  row: MarketRow
  /** A US or UK release by what looks like the same artist that this market's list never matched. */
  release: Release
}

export interface MarketMergeResult {
  market: string
  /** Rows on the list, before any were left out. */
  rows: number
  /** Rows matched to releases.json. */
  matches: MarketMatch[]
  /** Rows sold in no core market: this market's part of extras.json. */
  extras: MarketExtra[]
  skipped: SkippedRow[]
  /** Automatic matches below the matcher's confidence bar. */
  uncertain: MarketMatch[]
  /** Extras that may be a core release under another title. */
  nearMisses: NearMiss[]
  /** Override keys that named a missing row or release. */
  staleOverrides: string[]
}

export interface MarketsMerge {
  extras: Extra[]
  /** Release id in releases.json → extra markets that sell it. */
  soldIn: Map<string, string[]>
  /** The lists with their row-to-id maps brought up to date. */
  lists: MarketList[]
  results: MarketMergeResult[]
}

const NO_UK_OVERRIDES = { match: {}, ukOnly: [] }
/**
 * An unmatched pair worth a human look: clearly the same artist, or the same
 * title with half the artist's name right (a typo, a band credited instead of
 * "Various Artists").
 */
function isNearMiss(row: MarketRow, r: Release): boolean {
  const s = scorePair(row, r)
  if (s.artist >= 0.75) return true
  return s.title === 1 && (s.artist >= 0.5 || VARIOUS.test(row.artist))
}
const VARIOUS = /^various\b/i

const describeRow = (r: MarketRow): string => `${r.artist}: ${r.title} (${r.format})`

/** `slug`, then `slug-<market>`, then `slug-<market>-2`, … until it's free. */
function freeId(base: string, market: string, taken: (id: string) => boolean): string {
  if (!taken(base)) return base
  let id = `${base}-${market}`
  for (let n = 2; taken(id); n++) id = `${base}-${market}-${n}`
  return id
}

/**
 * Match every extra market's list against a season and rebuild its extras.
 *
 * Markets go in alphabetical order. A row is matched to releases.json first
 * (the UK matcher: artist and title, format as a tie-break, one-to-one); then
 * it keeps the extra it had before (the list's `ids`); then it is matched to
 * the extras other markets have; and otherwise it becomes a new extra. So one
 * record is one release however many lists it's on, and its id doesn't depend
 * on which market was added first.
 *
 * Extras are rebuilt from the lists each time. `previousExtras` only supplies
 * what a list can't: the Discogs id, and a description the list has dropped.
 */
export function mergeMarkets(
  core: Release[],
  inputs: MarketInput[],
  previousExtras: Extra[] = [],
): MarketsMerge {
  const sorted = [...inputs].sort((a, b) => (a.list.market < b.list.market ? -1 : 1))
  const coreIds = new Set(core.map((r) => r.id))
  const previous = new Map(previousExtras.map((r) => [r.id, r]))
  const reserved = new Set(sorted.flatMap((i) => Object.values(i.list.ids)))
  const extras = new Map<string, Extra>()
  const soldIn = new Map<string, string[]>()
  const lists: MarketList[] = []
  const results: MarketMergeResult[] = []

  for (const { list, overrides } of sorted) {
    const market = list.market
    const skipped: SkippedRow[] = []
    const byKey = new Map<string, MarketRow>()
    for (const row of list.rows) {
      const key = marketRowKey(row)
      if (byKey.has(key)) skipped.push({ row: describeRow(row), reason: 'listed twice' })
      else if (overrides.skip.includes(key)) {
        skipped.push({ row: describeRow(row), reason: 'skipped in the overrides' })
      } else if (slugify(`${row.artist} ${row.title}`) === '') {
        skipped.push({ row: describeRow(row), reason: 'no usable id' })
      } else byKey.set(key, row)
    }
    const rowOf = (key: string): MarketRow => byKey.get(key) as MarketRow

    // An override can name a core release or an extra: split them up.
    const pins = Object.entries(overrides.match)
    const corePins = Object.fromEntries(pins.filter(([, id]) => coreIds.has(id)))
    const known = (id: string): boolean => extras.has(id) || previous.has(id) || reserved.has(id)
    const extraPins = pins.filter(([, id]) => !coreIds.has(id) && known(id)).map(([k]) => k)
    const matched = matchUk(core, [...byKey.values()], {
      match: corePins,
      ukOnly: [...overrides.marketOnly, ...extraPins].filter((k) => byKey.has(k)),
    })
    for (const m of matched.matches) soldIn.set(m.usId, [...(soldIn.get(m.usId) ?? []), market])

    const ids: Record<string, string> = {}
    const claimed = new Set<string>()
    const claim = (key: string, id: string): void => {
      ids[key] = id
      claimed.add(id)
      const existing = extras.get(id)
      if (existing) {
        existing.markets = orderMarkets([...existing.markets, market])
        // One market's exclusive is an exclusive, whatever another calls it.
        if (!rowOf(key).notExclusive) existing.category = 'exclusive'
        return
      }
      const row = rowOf(key)
      const before = previous.get(id)
      extras.set(id, {
        id,
        artist: displayArtist(row.artist),
        title: row.title,
        label: row.label || 'Unknown',
        format: row.format,
        category: row.notExclusive ? NOT_EXCLUSIVE : 'exclusive',
        description: row.description || before?.description || '',
        discogsMasterId: before?.discogsMasterId ?? null,
        artFilename: `${id}.jpg`,
        quantity: null,
        upc: null,
        markets: [market],
      })
    }
    let open = matched.ukOnly.map((u) => u.key)
    const settle = (pick: (key: string) => string | undefined): void => {
      open = open.filter((key) => {
        const id = pick(key)
        if (id === undefined || coreIds.has(id) || claimed.has(id)) return true
        claim(key, id)
        return false
      })
    }

    settle((key) => {
      const id = overrides.match[key]
      return id !== undefined && known(id) ? id : undefined
    })
    settle((key) => list.ids[key])

    // Other markets' extras: those built above, and those a later market
    // already owns (its list is saved, so it had them before this market).
    const others = new Set(
      sorted.filter((i) => i.list.market !== market).flatMap((i) => Object.values(i.list.ids)),
    )
    const pool = [
      ...extras.values(),
      ...previousExtras.filter((r) => others.has(r.id) && !extras.has(r.id)),
    ].filter((r) => !claimed.has(r.id) && !coreIds.has(r.id))
    const shared = new Map(
      matchUk(pool, open.map(rowOf), NO_UK_OVERRIDES).matches.map((m) => [m.key, m.usId]),
    )
    settle((key) => shared.get(key))

    for (const key of open) {
      const row = rowOf(key)
      const base = slugify(`${displayArtist(row.artist)} ${row.title}`)
      claim(
        key,
        freeId(base, market, (id) => coreIds.has(id) || extras.has(id) || reserved.has(id)),
      )
    }

    const toMatch = (m: (typeof matched.matches)[number]): MarketMatch => ({
      key: m.key,
      row: rowOf(m.key),
      releaseId: m.usId,
      score: m.score,
    })
    const extraKeys = [...byKey.keys()].filter((k) => ids[k] !== undefined)
    const matchedIds = new Set(matched.matches.map((m) => m.usId))
    const missed = core.filter((r) => !matchedIds.has(r.id) && !VARIOUS.test(r.artist))
    results.push({
      market,
      rows: list.rows.length,
      matches: matched.matches.map(toMatch),
      extras: extraKeys.map((key) => {
        const id = ids[key] as string
        return { key, row: rowOf(key), id, isNew: !previous.has(id) }
      }),
      skipped,
      uncertain: matched.uncertain.map(toMatch),
      nearMisses: extraKeys.flatMap((key) =>
        missed
          .filter((r) => isNearMiss(rowOf(key), r))
          .map((release) => ({ key, row: rowOf(key), release })),
      ),
      staleOverrides: [
        ...pins
          .filter(([k, id]) => !byKey.has(k) || !(coreIds.has(id) || known(id)))
          .map(([k]) => k),
        ...overrides.marketOnly.filter((k) => !byKey.has(k)),
        ...overrides.skip.filter((k) => !list.rows.some((r) => marketRowKey(r) === k)),
      ],
    })
    lists.push({
      ...list,
      ids: Object.fromEntries(Object.entries(ids).sort(([a], [b]) => (a < b ? -1 : 1))),
    })
  }

  return { extras: [...extras.values()], soldIn, lists, results }
}

/** Share of a list's usable rows that are on releases.json. */
export function matchShare(result: MarketMergeResult): number {
  const usable = result.matches.length + result.extras.length
  return usable === 0 ? 0 : result.matches.length / usable
}

const percent = (n: number): string => `${Math.round(n * 100)}%`

/** Markdown report of one market's merge, for the step summary and the CLI. */
export function formatMarketReport(result: MarketMergeResult, seasonId: string): string {
  const section = (title: string, lines: string[], intro?: string): string[] =>
    lines.length === 0 ? [] : [`### ${title}`, '', ...(intro ? [intro, ''] : []), ...lines, '']
  const name = (r: { artist: string; title: string; format: string }): string =>
    `${r.artist} — ${r.title} (${r.format})`
  const fresh = result.extras.filter((e) => e.isNew).length
  const file = `markets/${result.market}-overrides.json`
  const marked = (rows: { row: MarketRow }[]): number =>
    rows.filter(({ row }) => row.notExclusive).length
  const [both, only] = [marked(result.matches), marked(result.extras)]
  return [
    `## ${result.market} list for ${seasonId}`,
    '',
    `${result.rows} rows: ${result.matches.length} on the US or UK list (${percent(matchShare(result))}), ` +
      `${result.extras.length} extras (${fresh} new), ${result.skipped.length} skipped.`,
    '',
    ...(both + only > 0
      ? [`Marked not exclusive: ${both + only} (${both} matched, ${only} extras).`, '']
      : []),
    ...section(
      'Check these matches',
      result.uncertain.map((m) => `- \`${m.key}\` → \`${m.releaseId}\` (${m.score})`),
      `Pin a correct one under \`match\`, or list a wrong one under \`marketOnly\`, in \`${file}\`.`,
    ),
    ...section(
      'Possible missed matches',
      result.nearMisses.map(
        (n) => `- \`${n.key}\`: ${name(n.row)}. Same as \`${n.release.id}\`: ${name(n.release)}?`,
      ),
      `Extras that look like a release nothing on this list matched. If it's the same record, pin it under \`match\` in \`${file}\`.`,
    ),
    ...section(
      'Stale overrides',
      result.staleOverrides.map((k) => `- \`${k}\``),
    ),
    ...section(
      'Skipped rows',
      result.skipped.map((s) => `- ${s.row}: ${s.reason}`),
    ),
    ...section(
      'Extras',
      result.extras.map(
        (e) =>
          `- ${name(e.row)} \`${e.key}\`${e.row.notExclusive ? ' (not exclusive)' : ''}${e.isNew ? '' : ' (already listed)'}`,
      ),
    ),
  ].join('\n')
}
