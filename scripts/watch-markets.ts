import { appendFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import {
  ingestMarket,
  type IngestMarketOptions,
  type IngestMarketOutcome,
  MarketListMismatchError,
} from './ingest-market.js'
import type { MarketAdapter } from './markets/adapter.js'
import { loadMarketList, readText, releasesPath } from './markets/files.js'
import { ADAPTERS } from './markets/index.js'
import { formatMarketReport, type MarketMergeResult } from './markets/merge.js'
import { type Env, isOn } from './markets/switches.js'
import { CurrentSeasonSchema } from './types.js'
import { createGitHubIssueClient, type IssueClient, noopIssueClient } from './watch/issues.js'

export const marketIssueTitle = (market: string, seasonId: string): string =>
  `watch-markets: could not merge the ${market} list for ${seasonId}`

export type MarketOutcome =
  | { kind: 'not-listed'; market: string; reason: string }
  | { kind: 'other-event'; market: string; reason: string }
  | { kind: 'unchanged'; market: string; url: string }
  | { kind: 'merged'; market: string; url: string; result: MarketMergeResult }
  | { kind: 'failed'; market: string; error: unknown }

export type WatchMarketsOutcome =
  | { kind: 'no-season' }
  | { kind: 'no-us-list'; seasonId: string }
  | { kind: 'checked'; seasonId: string; markets: MarketOutcome[] }

/** The markets to watch: all but those that need a switch turned on, unless it is. */
export const watched = (adapters: readonly MarketAdapter[], env: Env): MarketAdapter[] =>
  adapters.filter((a) => !a.optIn || isOn(a.optIn, env))

export interface WatchMarketsDeps {
  today: () => string
  adapters: readonly MarketAdapter[]
  ingest: (opts: IngestMarketOptions) => Promise<IngestMarketOutcome>
  issues: IssueClient
  log: (line: string) => void
}

const message = (err: unknown): string => (err instanceof Error ? err.message : JSON.stringify(err))

/** By this many days before the event a list should be up; the 2026 April one was up 73 days before. */
export const EXPECTED_DAYS_BEFORE = 30

async function checkMarket(
  adapter: MarketAdapter,
  season: { id: string; date: string },
  opts: { repoRoot: string; dryRun?: boolean | undefined },
  deps: WatchMarketsDeps,
): Promise<MarketOutcome> {
  const market = adapter.code
  const seasonId = season.id
  // Having no list to merge is normal, until it isn't: then it's a failure.
  const overdue =
    Date.parse(season.date) - Date.parse(deps.today()) <= EXPECTED_DAYS_BEFORE * 86_400_000
      ? `the event is on ${season.date}`
      : null
  const link = await adapter.discover(seasonId)
  if ('missing' in link) {
    const merged = (await loadMarketList(opts.repoRoot, seasonId, market)) !== null
    const problem = merged ? 'a list was already merged' : overdue
    if (problem && !link.manual) throw new Error(`No list found: ${link.missing}, but ${problem}.`)
    return { kind: 'not-listed', market, reason: link.missing }
  }

  const saved = await loadMarketList(opts.repoRoot, seasonId, market)
  if (saved && link.etag && saved.sourceUrl === link.url && saved.etag === link.etag) {
    return { kind: 'unchanged', market, url: link.url }
  }
  try {
    // Not every site sends an ETag. Without one the rows decide, so a page
    // that only changed around its table isn't a revision.
    const { kind, result } = await deps.ingest({
      repoRoot: opts.repoRoot,
      seasonId,
      market,
      listUrl: link.url,
      body: link.body,
      etag: link.etag,
      dryRun: opts.dryRun,
      onlyIfChanged: true,
    })
    return kind === 'merged' && result
      ? { kind, market, url: link.url, result }
      : { kind: 'unchanged', market, url: link.url }
  } catch (err) {
    if (err instanceof MarketListMismatchError) {
      if (overdue) throw new Error(`${err.message} But ${overdue}.`)
      return { kind: 'other-event', market, reason: err.message }
    }
    throw err
  }
}

/**
 * One run for the upcoming season (current.json): for each extra market, find
 * its list and merge it when it's new or revised. Waits quietly before the US
 * list is published, and, until 30 days before the event, before a market's list
 * is and while a market still shows another event's. A failure opens one issue per season and market, which the
 * next clean run closes, and doesn't stop the other markets.
 */
export async function runWatchMarkets(
  opts: { repoRoot: string; dryRun?: boolean },
  deps: WatchMarketsDeps,
): Promise<WatchMarketsOutcome> {
  const current = CurrentSeasonSchema.parse(
    JSON.parse(await readFile(resolve(opts.repoRoot, 'current.json'), 'utf8')),
  )
  if (current.date < deps.today()) return { kind: 'no-season' }
  const seasonId = current.id
  if ((await readText(releasesPath(opts.repoRoot, seasonId))) === null) {
    return { kind: 'no-us-list', seasonId }
  }

  const markets: MarketOutcome[] = []
  for (const adapter of deps.adapters) {
    const title = marketIssueTitle(adapter.code, seasonId)
    let outcome: MarketOutcome
    try {
      outcome = await checkMarket(adapter, current, opts, deps)
    } catch (error) {
      outcome = { kind: 'failed', market: adapter.code, error }
    }
    markets.push(outcome)
    if (opts.dryRun) continue
    try {
      if (outcome.kind === 'failed') {
        await deps.issues.ensure(
          title,
          [
            `The markets watcher failed for ${adapter.code}, ${seasonId}:`,
            '',
            // Every line indented, or the rest would be outside the code block.
            message(outcome.error).replace(/^/gm, '    '),
            '',
            'The saved data is unchanged. Retries daily.',
            'To merge by hand: run the `ingest-market` workflow with the list’s URL, and with `allow-removals` if the list really did lose rows.',
            'This issue closes itself after the next clean run.',
          ].join('\n'),
        )
      } else if (outcome.kind === 'merged' || outcome.kind === 'unchanged') {
        await deps.issues.close(title, `The ${adapter.code} list for ${seasonId} is up to date.`)
      }
    } catch (err) {
      deps.log(`updating the ${adapter.code} issue failed: ${message(err)}`)
    }
  }
  return { kind: 'checked', seasonId, markets }
}

function describe(o: WatchMarketsOutcome): string[] {
  if (o.kind === 'no-season') return ['No upcoming season.']
  if (o.kind === 'no-us-list') {
    return [`${o.seasonId}: US list not published yet; market lists wait for it.`]
  }
  return o.markets.map((m) => {
    switch (m.kind) {
      case 'not-listed':
        return `${o.seasonId}: no ${m.market} list to merge: ${m.reason}.`
      case 'other-event':
        return `${o.seasonId}: the ${m.market} list looks like another event’s; waiting for the new one. ${m.reason}`
      case 'unchanged':
        return `${o.seasonId}: ${m.market} list unchanged (${m.url}).`
      case 'merged':
        return `${o.seasonId}: merged ${m.url}.\n\n${formatMarketReport(m.result, o.seasonId)}`
      case 'failed':
        return `${o.seasonId}: the ${m.market} list failed: ${message(m.error)}`
    }
  })
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run')
  const token = process.env['GITHUB_TOKEN']
  const repo = process.env['GITHUB_REPOSITORY']
  const adapters = watched(ADAPTERS, process.env)
  for (const a of ADAPTERS) {
    if (!adapters.includes(a)) console.log(`${a.code}: not watched; ${a.optIn} isn’t "on".`)
  }
  const outcome = await runWatchMarkets(
    { repoRoot: resolve(process.cwd()), dryRun },
    {
      today: () => process.env['OVERRIDE_TODAY'] ?? new Date().toISOString().slice(0, 10),
      adapters,
      ingest: (o) => ingestMarket(o),
      issues: token && repo && !dryRun ? createGitHubIssueClient({ token, repo }) : noopIssueClient,
      log: (line) => console.log(line),
    },
  )
  const text = describe(outcome).join('\n\n')
  console.log(text)
  const summary = process.env['GITHUB_STEP_SUMMARY']
  if (summary) await appendFile(summary, `${text}\n`)
  const failed =
    outcome.kind === 'checked'
      ? outcome.markets.flatMap((m) => (m.kind === 'failed' ? [m] : []))
      : []
  for (const f of failed) console.error(f.error)
  // Failures are reported by now. Without this line the workflow knows the
  // watcher itself broke.
  const output = process.env['GITHUB_OUTPUT']
  if (output) await appendFile(output, 'checked=true\n')
  if (failed.length > 0) process.exitCode = 1
}

function isInvokedAsCli(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  if (entry.includes('vitest') || entry.includes('node_modules')) return false
  return entry.endsWith('watch-markets.ts') || entry.endsWith('watch-markets.js')
}

if (isInvokedAsCli()) {
  main().catch((err: unknown) => {
    console.error(err)
    process.exit(1)
  })
}
