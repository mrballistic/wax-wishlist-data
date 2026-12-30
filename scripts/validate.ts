import { readdir, readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

import type { ZodTypeAny } from 'zod'

import { ART_CANDIDATES_FILE, ArtCandidatesSchema } from './art/candidates.js'
import {
  checkReviewedBarcodes,
  loadReviewedBarcodes,
  REVIEWED_BARCODES_FILE,
} from './barcodes/reviewed.js'
import { DISCOGS_OVERRIDES_FILE, DiscogsOverridesSchema } from './discogs-overrides.js'
import { coverLogPath, CoverLogSchema } from './markets/cover-log.js'
import {
  extrasPath,
  loadExtras,
  loadMarketList,
  loadMarketOverrides,
  readText,
  savedMarketCodes,
} from './markets/files.js'
import { checkRegistry, checkSeasonMarkets, MARKETS_FILE } from './markets/registry.js'
import { RSD_EVENTS_FILE, RsdEventsSchema } from './rsd/site-index.js'
import {
  CurrentSeasonSchema,
  type MarketList,
  type MarketsRegistry,
  MarketsRegistrySchema,
  type Release,
  ReleaseListSchema,
  type SeasonsList,
  SeasonsListSchema,
} from './types.js'
import { ukListPath } from './uk/files.js'
import { CalendarSchema } from './watch/calendar.js'
import { SourcesSchema } from './watch/sources.js'

const REPO_ROOT = resolve(process.cwd())
const CURRENT_PATH = resolve(REPO_ROOT, 'current.json')
const SEASONS_PATH = resolve(REPO_ROOT, 'seasons.json')
const SOURCES_PATH = resolve(REPO_ROOT, 'sources.json')
const CALENDAR_PATH = resolve(REPO_ROOT, 'calendar.json')
const RSD_EVENTS_PATH = resolve(REPO_ROOT, RSD_EVENTS_FILE)
const RELEASES_DIR = resolve(REPO_ROOT, 'releases')

type Problem = { path: string; message: string }

/**
 * Per-season art coverage, reported but never fatal: a release whose
 * `artFilename` slot has no file yet is a normal state (the app shows a
 * placeholder until the cascade or wax-wishlist-art-admin fills it).
 */
const coverageLines: string[] = []

async function validateCurrent(): Promise<Problem[]> {
  const problems: Problem[] = []
  try {
    const raw = await readFile(CURRENT_PATH, 'utf8')
    const result = CurrentSeasonSchema.safeParse(JSON.parse(raw))
    if (!result.success) {
      problems.push({ path: CURRENT_PATH, message: result.error.toString() })
    }
  } catch (err) {
    problems.push({ path: CURRENT_PATH, message: `${(err as Error).message}` })
  }
  return problems
}

async function validateSeasons(): Promise<Problem[]> {
  const problems: Problem[] = []
  try {
    const raw = await readFile(SEASONS_PATH, 'utf8')
    const result = SeasonsListSchema.safeParse(JSON.parse(raw))
    if (!result.success) {
      problems.push({ path: SEASONS_PATH, message: result.error.toString() })
    }
  } catch (err) {
    problems.push({ path: SEASONS_PATH, message: `${(err as Error).message}` })
  }
  return problems
}

/** Watcher state files: validated when present (sources.json is seeded in a later step). */
async function validateOptional(path: string, schema: ZodTypeAny): Promise<Problem[]> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    return [{ path, message: (err as Error).message }]
  }
  try {
    const result = schema.safeParse(JSON.parse(raw))
    return result.success ? [] : [{ path, message: result.error.toString() }]
  } catch (err) {
    return [{ path, message: `${(err as Error).message}` }]
  }
}

/** markets.json, which the apps read: must exist, and its own rules must hold. */
async function validateRegistry(): Promise<{ problems: Problem[]; registry: MarketsRegistry | null }> {
  const path = resolve(REPO_ROOT, MARKETS_FILE)
  try {
    const registry = MarketsRegistrySchema.parse(JSON.parse(await readFile(path, 'utf8')))
    return { problems: checkRegistry(registry).map((message) => ({ path, message })), registry }
  } catch (err) {
    return { problems: [{ path, message: (err as Error).message }], registry: null }
  }
}

/** Do the season's files agree about its markets? Also parses the lists and their overrides. */
async function validateMarkets(
  seasonId: string,
  releases: Release[],
  registry: MarketsRegistry,
): Promise<Problem[]> {
  const path = resolve(RELEASES_DIR, seasonId)
  try {
    const seasons: SeasonsList = SeasonsListSchema.parse(JSON.parse(await readFile(SEASONS_PATH, 'utf8')))
    const current = CurrentSeasonSchema.parse(JSON.parse(await readFile(CURRENT_PATH, 'utf8')))
    const lists: MarketList[] = []
    for (const code of await savedMarketCodes(REPO_ROOT, seasonId)) {
      const list = await loadMarketList(REPO_ROOT, seasonId, code)
      if (list) lists.push(list)
      await loadMarketOverrides(REPO_ROOT, seasonId, code)
    }
    const season = seasons.find((s) => s.id === seasonId)
    const extras = await loadExtras(REPO_ROOT, seasonId)
    const messages = checkSeasonMarkets(
      {
        season,
        releases,
        extras,
        hasUk: (await readText(ukListPath(REPO_ROOT, seasonId))) !== null,
        lists,
      },
      registry,
    )
    if (
      current.id === seasonId &&
      JSON.stringify([current.markets, current.extrasUrl, current.basedOn]) !==
        JSON.stringify([season?.markets, season?.extrasUrl, season?.basedOn])
    ) {
      messages.push('current.json and seasons.json disagree about its markets')
    }
    if (extras) {
      const artFiles = new Set(await readdir(resolve(path, 'art')).catch(() => []))
      const covered = extras.filter((r) => r.artFilename && artFiles.has(r.artFilename))
      coverageLines.push(`  ${seasonId} extras: ${covered.length} / ${extras.length} art files present`)
    }
    return messages.map((message) => ({ path, message }))
  } catch (err) {
    return [{ path: extrasPath(REPO_ROOT, seasonId), message: (err as Error).message }]
  }
}

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

async function validateBarcodes(
  seasonId: string,
  releases: Release[],
  published: { seasonId: string; id: string; upc?: string | null | undefined }[],
): Promise<Problem[]> {
  const path = resolve(RELEASES_DIR, seasonId, REVIEWED_BARCODES_FILE)
  try {
    const reviewed = await loadReviewedBarcodes(REPO_ROOT, seasonId)
    return checkReviewedBarcodes(reviewed, releases, published, seasonId).map((message) => ({
      path,
      message,
    }))
  } catch (err) {
    return [{ path, message: (err as Error).message }]
  }
}

async function validateReleases(registry: MarketsRegistry | null): Promise<Problem[]> {
  const problems: Problem[] = []
  let entries: string[] = []
  try {
    entries = await readdir(RELEASES_DIR)
  } catch {
    return problems
  }

  const published: { seasonId: string; id: string; upc?: string | null | undefined }[] = []
  for (const seasonId of entries) {
    const raw = await readText(resolve(RELEASES_DIR, seasonId, 'releases.json')).catch(() => null)
    // A list that doesn't parse is reported below.
    const list = raw === null ? null : ReleaseListSchema.safeParse(parseJson(raw))
    if (list?.success) published.push(...list.data.map(({ id, upc }) => ({ seasonId, id, upc })))
  }

  for (const entry of entries) {
    const dir = resolve(RELEASES_DIR, entry)
    const info = await stat(dir).catch(() => null)
    if (!info?.isDirectory()) continue
    problems.push(...(await validateOptional(resolve(dir, ART_CANDIDATES_FILE), ArtCandidatesSchema)))
    problems.push(...(await validateOptional(resolve(dir, DISCOGS_OVERRIDES_FILE), DiscogsOverridesSchema)))
    problems.push(...(await validateOptional(coverLogPath(REPO_ROOT, entry), CoverLogSchema)))
    const releasesPath = resolve(dir, 'releases.json')
    try {
      const raw = await readFile(releasesPath, 'utf8')
      const result = ReleaseListSchema.safeParse(JSON.parse(raw))
      if (!result.success) {
        problems.push({ path: releasesPath, message: result.error.toString() })
        continue
      }
      const artFiles = new Set(await readdir(resolve(dir, 'art')).catch(() => []))
      const covered = result.data.filter((r) => r.artFilename && artFiles.has(r.artFilename))
      coverageLines.push(`  ${entry}: ${covered.length} / ${result.data.length} art files present`)
      if (registry) problems.push(...(await validateMarkets(entry, result.data, registry)))
      problems.push(...(await validateBarcodes(entry, result.data, published)))
    } catch (err) {
      problems.push({ path: releasesPath, message: `${(err as Error).message}` })
    }
  }
  return problems
}

async function main(): Promise<void> {
  const { problems: registryProblems, registry } = await validateRegistry()
  const problems = [
    ...registryProblems,
    ...(await validateCurrent()),
    ...(await validateSeasons()),
    ...(await validateOptional(SOURCES_PATH, SourcesSchema)),
    ...(await validateOptional(CALENDAR_PATH, CalendarSchema)),
    ...(await validateOptional(RSD_EVENTS_PATH, RsdEventsSchema)),
    ...(await validateReleases(registry)),
  ]

  if (coverageLines.length > 0) {
    console.log(['Art coverage:', ...coverageLines].join('\n'))
  }

  if (problems.length === 0) {
    console.log('All JSON files validated against Zod schemas.')
    return
  }

  for (const p of problems) {
    console.error(`INVALID ${p.path}\n  ${p.message}`)
  }
  process.exit(1)
}

main().catch((err: unknown) => {
  console.error(err)
  process.exit(1)
})
