import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import { applyDiscogsOverrides, loadDiscogsOverrides } from './discogs-overrides.js'
import type { MarketAdapter, SkippedRow } from './markets/adapter.js'
import { buildMarkets, writeMarkets } from './markets/apply.js'
import { type FetchedList, fetchList } from './markets/fetch.js'
import { loadMarketList } from './markets/files.js'
import { adapterFor } from './markets/index.js'
import { formatMarketReport, type MarketMergeResult, matchShare } from './markets/merge.js'
import { droppedRows, MAX_DROPPED_SHARE } from './markets/revision.js'
import type { MarketList } from './types.js'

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
  fetchList: (url: string) => Promise<Omit<FetchedList, 'url'> | null>
  now: () => string
  log: (line: string) => void
}

const defaultDeps: IngestMarketDeps = {
  adapter: adapterFor,
  fetchList: (url) => fetchList(url),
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

/**
 * Merge an extra market's list into a published season: put `markets` on every
 * release, write what no core market sells to extras.json, and stamp
 * current.json. The season's US list must already be published. Every other
 * saved market is re-applied on the way. Fetches nothing but the list, so it
 * takes seconds; scripts/fill-markets.ts then looks up Discogs ids and covers.
 */
export async function ingestMarket(
  opts: IngestMarketOptions,
  deps: Partial<IngestMarketDeps> = {},
): Promise<IngestMarketOutcome> {
  const d = { ...defaultDeps, ...deps }
  const { repoRoot, seasonId, market } = opts
  const adapter = d.adapter(market)
  const rules = {
    minRows: adapter.minRows,
    minMatchShare: adapter.minMatchShare,
    ...adapter.rules?.(seasonId),
  }
  const saved = await loadMarketList(repoRoot, seasonId, market)

  let incoming: MarketList | undefined
  let skipped: SkippedRow[] = []
  if (opts.listUrl) {
    const fetched = opts.body
      ? { body: opts.body, etag: opts.etag ?? null }
      : await d.fetchList(opts.listUrl)
    if (!fetched) throw new Error(`HTTP 404 fetching ${opts.listUrl}`)
    const parsed = await adapter.parse(fetched.body, {
      seasonId,
      saved: saved?.rows,
      fetchMore: d.fetchList,
    })
    if (parsed.rows.length < rules.minRows) {
      throw new Error(
        `Parsed only ${parsed.rows.length} rows from ${opts.listUrl} (expected at least ${rules.minRows}); nothing written.`,
      )
    }
    if (rules.maxRows !== undefined && parsed.rows.length > rules.maxRows) {
      throw new Error(
        `${opts.listUrl} has ${parsed.rows.length} rows (expected at most ${rules.maxRows}): it looks like a full list, ` +
          `not additions to the ${rules.basedOn} one; nothing written. If it is, change the ${market} adapter’s rules for ${seasonId}.`,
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
      ...(rules.basedOn ? { basedOn: rules.basedOn } : {}),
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
  if (incoming && share < rules.minMatchShare) {
    throw new MarketListMismatchError(
      `Only ${result.matches.length} of ${result.matches.length + result.extras.length} ${market} rows match ${seasonId}'s list ` +
        `(${Math.round(share * 100)}%, need ${rules.minMatchShare * 100}%): probably another event's list; nothing written.`,
    )
  }
  if (opts.dryRun) return { kind: 'merged', result }

  const extras = applyDiscogsOverrides(
    built.extras ?? [],
    await loadDiscogsOverrides(repoRoot, seasonId),
  )
  await writeMarkets(repoRoot, seasonId, { ...built, extras }, d.now)
  return { kind: 'merged', result }
}

const USAGE =
  'Usage: pnpm tsx scripts/ingest-market.ts <season-id> <market-code> [<list-url>] [--from=<saved copy of the list>] [--save=<folder for what it fetches>] [--dry-run] [--allow-removals]'

/** `…/black-friday/2026/list.pdf` → `black-friday-2026-list.pdf`; a page gets `.html`. */
const fileFor = (url: string): string => {
  const name = new URL(url).pathname.split('/').filter(Boolean).join('-') || 'index'
  return /\.\w{3,4}$/.test(name) ? name : `${name}.html`
}

/** `fetchList`, keeping a copy of each answer in `dir`. */
export function savingFetch(
  dir: string,
  fetchOne: IngestMarketDeps['fetchList'] = (url) => fetchList(url),
): IngestMarketDeps['fetchList'] {
  return async (url) => {
    const got = await fetchOne(url)
    console.log(`fetched ${url}: ${got ? `${got.body.length} bytes` : 'HTTP 404'}`)
    if (got) {
      await mkdir(dir, { recursive: true })
      await writeFile(resolve(dir, fileFor(url)), got.body)
    }
    return got
  }
}

/** Reads what `savingFetch` kept, and fetches nothing. A file that isn't there counts as not found. */
export function savedFetch(dir: string): IngestMarketDeps['fetchList'] {
  return async (url) => {
    const body = await readFile(resolve(dir, fileFor(url))).catch(() => null)
    return body && { body, etag: null }
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const from = argv.find((a) => a.startsWith('--from='))?.slice('--from='.length)
  const save = argv.find((a) => a.startsWith('--save='))?.slice('--save='.length)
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
  const { result } = await ingestMarket(
    {
      repoRoot: resolve(process.cwd()),
      seasonId,
      market,
      listUrl,
      body: from ? await readFile(resolve(from)) : undefined,
      dryRun: argv.includes('--dry-run'),
      allowRemovals: argv.includes('--allow-removals'),
    },
    // With --from, nothing is fetched: a second file has to be beside the first.
    from
      ? { fetchList: savedFetch(dirname(resolve(from))) }
      : save
        ? { fetchList: savingFetch(resolve(save)) }
        : {},
  )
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
