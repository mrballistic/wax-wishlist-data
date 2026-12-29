import { appendFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { writeArtCandidates } from './art/candidates.js'
import { applyDiscogsOverrides, isPinned, loadDiscogsOverrides } from './discogs-overrides.js'
import { enrichDiscogs } from './enrich-discogs.js'
import { formatCoverageSummary, runArtCascade } from './fetch-art.js'
import type { MarketAdapter, SkippedRow } from './markets/adapter.js'
import { buildMarkets, writeMarkets } from './markets/apply.js'
import { fillMarketCovers } from './markets/covers.js'
import { fetchList } from './markets/fetch.js'
import { loadMarketList } from './markets/files.js'
import { adapterFor } from './markets/index.js'
import { formatMarketReport, type MarketMergeResult, matchShare } from './markets/merge.js'
import { droppedRows, MAX_DROPPED_SHARE } from './markets/revision.js'
import { type MarketList, type RawRelease, type Release, toRawRelease } from './types.js'

/** The list barely overlaps the season's: almost certainly another event's. */
export class MarketListMismatchError extends Error {
  override name = 'MarketListMismatchError'
}

/** The list lost too many of the rows saved from it: half a page, not a revision. */
export class MarketRevisionError extends Error {
  override name = 'MarketRevisionError'
}

export interface IngestMarketDeps {
  adapter: (code: string) => MarketAdapter
  fetchList: (url: string) => Promise<{ body: Buffer; etag: string | null } | null>
  discogs: (releases: Release[]) => Promise<Release[]>
  covers: (
    results: MarketMergeResult[],
    opts: { repoRoot: string; seasonId: string; log: (line: string) => void },
  ) => Promise<unknown>
  art: (opts: { repoRoot: string; seasonId: string; releases: RawRelease[] }) => Promise<void>
  now: () => string
  log: (line: string) => void
}

const defaultDeps: IngestMarketDeps = {
  adapter: adapterFor,
  fetchList: (url) => fetchList(url),
  discogs: enrichDiscogs,
  covers: fillMarketCovers,
  art: async ({ repoRoot, seasonId, releases }) => {
    const summary = await runArtCascade(releases, {
      artDir: resolve(repoRoot, 'releases', seasonId, 'art'),
      manualArtDir: resolve(repoRoot, 'manual-art'),
      discogsConsumerKey: process.env['DISCOGS_CONSUMER_KEY'],
      discogsConsumerSecret: process.env['DISCOGS_CONSUMER_SECRET'],
      metabrainzAccessToken: process.env['METABRAINZ_ACCESS_TOKEN'],
      seasonId,
    })
    console.log(formatCoverageSummary(summary))
    const outcome = await writeArtCandidates(
      resolve(repoRoot, 'releases', seasonId),
      summary.suggestions,
    )
    console.log(
      `art-candidates.json: ${outcome} (${summary.suggestions.size} releases with suggestions)`,
    )
  },
  now: () => new Date().toISOString(),
  log: (line) => console.log(line),
}

export interface IngestMarketOptions {
  repoRoot: string
  seasonId: string
  market: string
  /** Fetch and parse this list; omit to re-merge the saved markets/<code>.json (after editing its overrides). */
  listUrl?: string | undefined
  /** The list itself, when the caller already has it: nothing is fetched. */
  body?: Buffer | undefined
  /** The ETag that came with `body`. */
  etag?: string | undefined
  /** Report only: write nothing. */
  dryRun?: boolean | undefined
  /** Stop, writing nothing, when the list has the same rows as the saved one. */
  onlyIfChanged?: boolean | undefined
  /** Accept a list without many of the saved rows. For a person to decide, never the watcher. */
  allowRemovals?: boolean | undefined
}

export interface IngestMarketOutcome {
  kind: 'merged' | 'unchanged'
  /** This market's merge; null when unchanged. */
  result: MarketMergeResult | null
}

const message = (err: unknown): string => (err instanceof Error ? err.message : JSON.stringify(err))

/**
 * Merge an extra market's list into a published season: put `markets` on every
 * release, write what no core market sells to extras.json, look up Discogs ids
 * and covers for those, and stamp current.json. The season's US list must
 * already be published. Every other saved market is re-applied on the way.
 */
export async function ingestMarket(
  opts: IngestMarketOptions,
  deps: Partial<IngestMarketDeps> = {},
): Promise<IngestMarketOutcome> {
  const d = { ...defaultDeps, ...deps }
  const { repoRoot, seasonId, market } = opts
  const adapter = d.adapter(market)
  const saved = await loadMarketList(repoRoot, seasonId, market)

  let incoming: MarketList | undefined
  let skipped: SkippedRow[] = []
  if (opts.listUrl) {
    const fetched = opts.body
      ? { body: opts.body, etag: opts.etag ?? null }
      : await d.fetchList(opts.listUrl)
    if (!fetched) throw new Error(`HTTP 404 fetching ${opts.listUrl}`)
    const parsed = await adapter.parse(fetched.body)
    if (parsed.rows.length < adapter.minRows) {
      throw new Error(
        `Parsed only ${parsed.rows.length} rows from ${opts.listUrl} (expected at least ${adapter.minRows}); nothing written.`,
      )
    }
    if (opts.onlyIfChanged && saved && JSON.stringify(saved.rows) === JSON.stringify(parsed.rows)) {
      return { kind: 'unchanged', result: null }
    }
    // Before the match share: once a list is saved, another event's list in
    // its place is also a loss to report, not something to wait out.
    const dropped = saved && !opts.allowRemovals ? droppedRows(saved.rows, parsed.rows) : []
    if (saved && dropped.length > saved.rows.length * MAX_DROPPED_SHARE) {
      const share = Math.round((dropped.length / saved.rows.length) * 100)
      throw new MarketRevisionError(
        `The list now has ${parsed.rows.length} rows and drops ${dropped.length} of the ${saved.rows.length} saved ${market} rows ` +
          `(${share}%, limit ${MAX_DROPPED_SHARE * 100}%); nothing written. ` +
          'If the source really removed them, merge it by hand and allow removals.',
      )
    }
    skipped = parsed.skipped
    incoming = {
      market,
      sourceUrl: opts.listUrl,
      ...(fetched.etag ? { etag: fetched.etag } : {}),
      fetchedAt: d.now(),
      rows: parsed.rows,
      ids: {},
    }
  } else if (!saved) {
    throw new Error(`${seasonId} has no markets/${market}.json yet: pass the list’s URL.`)
  }

  const built = await buildMarkets(repoRoot, seasonId, incoming)
  const mine = built.results.find((r) => r.market === market)
  if (!mine) throw new Error('unreachable: merge without the market’s list')
  const result = {
    ...mine,
    rows: mine.rows + skipped.length,
    skipped: [...skipped, ...mine.skipped],
  }
  d.log(
    `${result.rows} ${market} rows: ${result.matches.length} on the US or UK list, ${result.extras.length} extras`,
  )

  const share = matchShare(result)
  if (incoming && share < adapter.minMatchShare) {
    throw new MarketListMismatchError(
      `Only ${result.matches.length} of ${result.matches.length + result.extras.length} ${market} rows match ${seasonId}'s list ` +
        `(${Math.round(share * 100)}%, need ${adapter.minMatchShare * 100}%): probably another event's list; nothing written.`,
    )
  }
  if (opts.dryRun) return { kind: 'merged', result }

  // Discogs only for extras without an id, with the hand fixes in
  // discogs-overrides.json applied before and after, as ingest-uk does.
  const overrides = await loadDiscogsOverrides(repoRoot, seasonId)
  let extras = applyDiscogsOverrides(built.extras ?? [], overrides)
  const needing = extras.filter((r) => r.discogsMasterId === null && !isPinned(r.id, overrides))
  if (needing.length > 0) {
    try {
      const found = new Map((await d.discogs(needing)).map((r) => [r.id, r.discogsMasterId]))
      extras = applyDiscogsOverrides(
        extras.map((r) => ({
          ...r,
          discogsMasterId: r.discogsMasterId ?? found.get(r.id) ?? null,
        })),
        overrides,
      )
    } catch (err) {
      d.log(`discogs lookup failed: ${message(err)}`)
    }
  }
  await writeMarkets(repoRoot, seasonId, { ...built, extras }, d.now)

  // The list's own covers first, then the cascade for whatever is still
  // missing. It gets the whole season, as in ingest-uk, because it rewrites
  // art-candidates.json from what it's given. Neither replaces a file.
  try {
    await d.covers(built.results, { repoRoot, seasonId, log: d.log })
    await d.art({ repoRoot, seasonId, releases: [...built.releases, ...extras].map(toRawRelease) })
  } catch (err) {
    d.log(`art failed: ${message(err)}`)
  }
  return { kind: 'merged', result }
}

const USAGE =
  'Usage: pnpm tsx scripts/ingest-market.ts <season-id> <market-code> [<list-url>] [--from=<saved copy of the list>] [--dry-run] [--allow-removals]'

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const from = argv.find((a) => a.startsWith('--from='))?.slice('--from='.length)
  const [seasonId, market, listUrl] = argv.filter((a) => !a.startsWith('--'))
  if (
    !seasonId ||
    !market ||
    (listUrl !== undefined && !URL.canParse(listUrl)) ||
    (from && !listUrl)
  ) {
    console.error(USAGE)
    process.exit(1)
    return
  }
  const { result } = await ingestMarket({
    repoRoot: resolve(process.cwd()),
    seasonId,
    market,
    listUrl,
    body: from ? await readFile(resolve(from)) : undefined,
    dryRun: argv.includes('--dry-run'),
    allowRemovals: argv.includes('--allow-removals'),
  })
  if (!result) return
  const report = formatMarketReport(result, seasonId)
  console.log(report)
  const summary = process.env['GITHUB_STEP_SUMMARY']
  if (summary) await appendFile(summary, `${report}\n`)
}

function isInvokedAsCli(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  if (entry.includes('vitest') || entry.includes('node_modules')) return false
  return entry.endsWith('ingest-market.ts') || entry.endsWith('ingest-market.js')
}

if (isInvokedAsCli()) {
  main().catch((err: unknown) => {
    console.error(err)
    process.exit(1)
  })
}
