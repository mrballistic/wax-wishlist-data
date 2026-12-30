import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { unlockerFromEnv } from './art/brightdata.js'
import { writeArtCandidates } from './art/candidates.js'
import { applyReviewedBarcodes, clearReviewedBarcodes, loadReviewedBarcodes } from './barcodes/reviewed.js'
import { applyDiscogsOverrides, isPinned, loadDiscogsOverrides } from './discogs-overrides.js'
import { enrichDiscogs } from './enrich-discogs.js'
import { formatCoverageSummary, runArtCascade } from './fetch-art.js'
import { writeCurrent, writeReleases } from './generate-json.js'
import { reapplyMarkets } from './markets/apply.js'
import { enrichFromSite } from './rsd/enrich.js'
import { getSiteIndex, type SiteIndex } from './rsd/site-index.js'
import { CurrentSeasonSchema, isUsRelease, type RawRelease, type Release, ReleaseListSchema, toRawRelease } from './types.js'
import { createUkSite, enrichFromUkSite, type UkSite } from './uk/site.js'

export interface RefreshDeps {
  siteIndex: (opts: { seasonId: string; expectedCount: number }) => Promise<SiteIndex | null>
  discogs: (releases: Release[]) => Promise<Release[]>
  art: (opts: { repoRoot: string; seasonId: string; releases: RawRelease[] }) => Promise<void>
  ukSite: () => UkSite
}

const defaultDeps: RefreshDeps = {
  siteIndex: (o) => getSiteIndex({ ...o, unlocker: unlockerFromEnv() }),
  ukSite: () => createUkSite(),
  discogs: (releases) => enrichDiscogs(releases),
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
    const outcome = await writeArtCandidates(resolve(repoRoot, 'releases', seasonId), summary.suggestions)
    console.log(`art-candidates.json: ${outcome} (${summary.suggestions.size} releases with suggestions)`)
  },
}

export async function refreshSeason(
  opts: { repoRoot: string; seasonId: string; now?: () => string },
  deps: Partial<RefreshDeps> = {},
): Promise<{ dataChanged: boolean; stamped: boolean }> {
  const d = { ...defaultDeps, ...deps }
  const now = opts.now ?? (() => new Date().toISOString())
  const releasesPath = resolve(opts.repoRoot, 'releases', opts.seasonId, 'releases.json')
  const original = ReleaseListSchema.parse(JSON.parse(await readFile(releasesPath, 'utf8')))
  // Reviewed barcodes come off before the official pages are read and go back on
  // after, only where those still have none.
  const barcodes = await loadReviewedBarcodes(opts.repoRoot, opts.seasonId)
  let releases = clearReviewedBarcodes(original, barcodes)
  // recordstoreday.com lists US releases only; UK exclusives stay out of the
  // site match so they can't pick up a US release's data.
  const usReleases = releases.filter(isUsRelease)
  const season = usReleases.map(toRawRelease)

  try {
    const index = await d.siteIndex({ seasonId: opts.seasonId, expectedCount: usReleases.length })
    if (index) {
      const res = enrichFromSite(usReleases, index, season)
      const filled = new Map(res.releases.map((r) => [r.id, r]))
      releases = releases.map((r) => filled.get(r.id) ?? r)
      console.log(`site: filled ${res.changed} releases`)
    } else {
      console.log('site: no index available; skipping')
    }
  } catch (err) {
    console.warn(`site enrichment failed: ${(err as Error).message}`)
  }
  releases = applyReviewedBarcodes(releases, barcodes)

  try {
    // Hand fixes first (a pin replaces a wrong id; a rejected id is cleared
    // and searched again), then again on the results.
    const overrides = await loadDiscogsOverrides(opts.repoRoot, opts.seasonId)
    releases = applyDiscogsOverrides(releases, overrides)
    const needing = releases.filter((r) => r.discogsMasterId == null && !isPinned(r.id, overrides))
    if (needing.length > 0) {
      const found = new Map((await d.discogs(needing)).map((r) => [r.id, r]))
      releases = applyDiscogsOverrides(
        releases.map((r) => found.get(r.id) ?? r),
        overrides,
      )
    }
  } catch (err) {
    console.warn(`discogs enrichment failed: ${(err as Error).message}`)
  }

  // UK exclusives: recordstoreday.co.uk pages appear over time, so keep
  // looking for the ones still missing a description, link or cover. No
  // request at all when the season has no UK exclusives or they're complete.
  releases = (await enrichFromUkSite(releases, { repoRoot: opts.repoRoot, seasonId: opts.seasonId, site: d.ukSite() }))
    .releases

  const dataChanged = JSON.stringify(releases) !== JSON.stringify(original)
  let stamped = false
  if (dataChanged) {
    await writeReleases(releasesPath, releases)
    const currentPath = resolve(opts.repoRoot, 'current.json')
    try {
      const current = CurrentSeasonSchema.parse(JSON.parse(await readFile(currentPath, 'utf8')))
      if (current.id === opts.seasonId) {
        await writeCurrent(currentPath, { ...current, contentUpdatedAt: now() })
        stamped = true
      }
    } catch (err) {
      console.warn(`current.json not stamped: ${(err as Error).message}`)
    }
  }

  // The refresh fills fields on releases.json only; extras.json is rebuilt
  // from the market lists, which are what decides who sells what.
  await reapplyMarkets(opts.repoRoot, opts.seasonId, now)

  // An art failure must not lose the data changes above: the workflow commits
  // whatever was written as long as this script exits 0.
  try {
    await d.art({ repoRoot: opts.repoRoot, seasonId: opts.seasonId, releases: releases.map(toRawRelease) })
  } catch (err) {
    console.warn(`art cascade failed: ${err instanceof Error ? err.message : JSON.stringify(err)}`)
  }
  return { dataChanged, stamped }
}

async function main(): Promise<void> {
  const seasonId = process.argv[2]
  if (!seasonId) {
    console.error('Usage: pnpm tsx scripts/refresh-season.ts <season-id>')
    process.exit(1)
    return
  }
  const res = await refreshSeason({ repoRoot: resolve(process.cwd()), seasonId })
  console.log(`dataChanged=${res.dataChanged} stamped=${res.stamped}`)
}

function isInvokedAsCli(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  if (entry.includes('vitest') || entry.includes('node_modules')) return false
  return entry.endsWith('refresh-season.ts') || entry.endsWith('refresh-season.js')
}

if (isInvokedAsCli()) {
  main().catch((err: unknown) => {
    console.error(err)
    process.exit(1)
  })
}
