import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { refreshTarget } from './art-refresh-target.js'
import { applyDiscogsOverrides, isPinned, loadDiscogsOverrides } from './discogs-overrides.js'
import { enrichDiscogs } from './enrich-discogs.js'
import { runArtCascade } from './fetch-art.js'
import { buildMarkets, writeMarkets } from './markets/apply.js'
import { fillMarketCovers } from './markets/covers.js'
import { ADAPTERS } from './markets/index.js'
import { isOn } from './markets/switches.js'
import { CurrentSeasonSchema, type Extra, type Release, toRawRelease } from './types.js'

/** Extras per write, so a run that is cut off keeps what it found. */
const BATCH = 20

export interface FillMarketsDeps {
  discogs: (releases: Release[]) => Promise<Release[]>
  covers: typeof fillMarketCovers
  /** Whether a market's covers are for extras no other source has one for. */
  coversAreLastResort: (market: string) => boolean
  /** False while the market's switch is off: then its site gets no request. */
  mayFetch: (market: string) => boolean
  art: (opts: { repoRoot: string; seasonId: string; extras: Extra[] }) => Promise<unknown>
  now: () => string
  /** Milliseconds, for the time limit. */
  clock: () => number
  log: (line: string) => void
}

const defaultDeps: FillMarketsDeps = {
  discogs: enrichDiscogs,
  covers: fillMarketCovers,
  coversAreLastResort: (market) => ADAPTERS.some((a) => a.code === market && a.coversAreLastResort),
  mayFetch: (market) => {
    const optIn = ADAPTERS.find((a) => a.code === market)?.optIn
    return optIn === undefined || isOn(optIn)
  },
  art: ({ repoRoot, seasonId, extras }) =>
    runArtCascade(extras.map(toRawRelease), {
      artDir: resolve(repoRoot, 'releases', seasonId, 'art'),
      manualArtDir: resolve(repoRoot, 'manual-art'),
      discogsConsumerKey: process.env['DISCOGS_CONSUMER_KEY'],
      discogsConsumerSecret: process.env['DISCOGS_CONSUMER_SECRET'],
      metabrainzAccessToken: process.env['METABRAINZ_ACCESS_TOKEN'],
      seasonId,
      // recordstoreday.com's pictures are of US releases, which extras aren't.
      // Without them this run also has no suggestions to write to
      // art-candidates.json, which the daily refresh keeps for the US list.
      indexedSources: [],
    }),
  now: () => new Date().toISOString(),
  clock: () => Date.now(),
  log: (line) => console.log(line),
}

const message = (err: unknown): string => (err instanceof Error ? err.message : JSON.stringify(err))

const batches = <T>(items: T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / BATCH) }, (_, i) =>
    items.slice(i * BATCH, (i + 1) * BATCH),
  )

/**
 * Look up what a season's extras still lack: Discogs ids, then the covers
 * their lists link, then the art cascade for the rest. Separate from the merge
 * because a first list has about 260 extras: the merge is published first, and
 * this stops at its time limit and picks up where it left off on the next run.
 * Everything found is written as it goes. Touches only extras and their covers.
 */
export async function fillMarkets(
  opts: { repoRoot: string; seasonId: string; minutes?: number | undefined },
  deps: Partial<FillMarketsDeps> = {},
): Promise<{ finished: boolean }> {
  const d = { ...defaultDeps, ...deps }
  const { repoRoot, seasonId } = opts
  const end = opts.minutes === undefined ? Infinity : d.clock() + opts.minutes * 60_000
  const timeUp = (): boolean => d.clock() >= end

  const built = await buildMarkets(repoRoot, seasonId)
  if (!built.extras) return { finished: true }

  const overrides = await loadDiscogsOverrides(repoRoot, seasonId)
  let extras = applyDiscogsOverrides(built.extras, overrides)
  const needing = extras.filter((r) => r.discogsMasterId === null && !isPinned(r.id, overrides))
  try {
    for (const batch of batches(needing)) {
      if (timeUp()) break
      const found = new Map((await d.discogs(batch)).map((r) => [r.id, r.discogsMasterId]))
      extras = applyDiscogsOverrides(
        extras.map((r) => ({
          ...r,
          discogsMasterId: r.discogsMasterId ?? found.get(r.id) ?? null,
        })),
        overrides,
      )
      await writeMarkets(repoRoot, seasonId, { ...built, extras }, d.now)
    }
  } catch (err) {
    d.log(`discogs lookup failed: ${message(err)}`)
  }

  // The organizer's own picture beats a search, unless we may use it only when
  // the search finds nothing. Neither replaces a file.
  const open = built.results.filter((r) => d.mayFetch(r.market))
  for (const r of built.results) {
    if (!open.includes(r)) d.log(`${r.market}: switched off, so no covers from its site`)
  }
  const last = open.filter((r) => d.coversAreLastResort(r.market))
  const first = open.filter((r) => !last.includes(r))
  const coverOpts = { repoRoot, seasonId, log: d.log, timeUp, now: d.now }
  try {
    await d.covers(first, coverOpts)
    for (const batch of batches(extras)) {
      if (timeUp()) break
      await d.art({ repoRoot, seasonId, extras: batch })
    }
    if (last.length > 0) await d.covers(last, coverOpts)
  } catch (err) {
    d.log(`art failed: ${message(err)}`)
  }
  const finished = !timeUp()
  if (!finished) d.log(`stopped after ${opts.minutes} minutes; the next run carries on`)
  return { finished }
}

const USAGE = 'Usage: pnpm tsx scripts/fill-markets.ts [<season-id>] [--minutes=<limit>]'

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const limit = argv.find((a) => a.startsWith('--minutes='))?.slice('--minutes='.length)
  const minutes = limit === undefined ? undefined : Number(limit)
  if (minutes !== undefined && !(minutes > 0)) {
    console.error(USAGE)
    process.exit(1)
    return
  }
  const repoRoot = resolve(process.cwd())
  const today = process.env['OVERRIDE_TODAY'] ?? new Date().toISOString().slice(0, 10)
  const seasonId =
    argv.find((a) => !a.startsWith('--')) ??
    refreshTarget(
      CurrentSeasonSchema.parse(
        JSON.parse(await readFile(resolve(repoRoot, 'current.json'), 'utf8')),
      ),
      today,
    )
  if (seasonId === null) {
    console.log('No season to fill.')
    return
  }
  await fillMarkets({ repoRoot, seasonId, minutes })
}

function isInvokedAsCli(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  if (entry.includes('vitest') || entry.includes('node_modules')) return false
  return entry.endsWith('fill-markets.ts') || entry.endsWith('fill-markets.js')
}

if (isInvokedAsCli()) {
  main().catch((err: unknown) => {
    console.error(err)
    process.exit(1)
  })
}
