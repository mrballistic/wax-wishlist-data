import { unlink } from 'node:fs/promises'
import { resolve } from 'node:path'

import { writeCurrent, writeExtras, writeReleases, writeSeasons } from '../generate-json.js'
import { RAW_BASE } from '../register-season.js'
import {
  CurrentSeasonSchema,
  type Extra,
  type MarketList,
  type Release,
  ReleaseListSchema,
  SeasonsListSchema,
} from '../types.js'
import { ukListPath } from '../uk/files.js'

import {
  EXTRAS_FILE,
  extrasPath,
  loadExtras,
  loadMarketList,
  loadMarketOverrides,
  readText,
  releasesPath,
  savedMarketCodes,
  writeMarketList,
} from './files.js'
import { type MarketInput, type MarketMergeResult, mergeMarkets } from './merge.js'
import { orderMarkets, type SeasonMarketFields, stampReleases, stampSeason } from './stamp.js'

export interface BuiltMarkets {
  /** releases.json, stamped with `markets` (or cleared of it). */
  releases: Release[]
  /** extras.json, or null when no extra market is merged and there should be no file. */
  extras: Extra[] | null
  lists: MarketList[]
  results: MarketMergeResult[]
  /** The season object's market fields, or null for a season without any. */
  season: SeasonMarketFields | null
}

/**
 * Work out a season's market data from what is on disk, without writing.
 * `incoming` stands in for that market's saved list (a newly fetched one).
 */
export async function buildMarkets(
  repoRoot: string,
  seasonId: string,
  incoming?: MarketList,
): Promise<BuiltMarkets> {
  const raw = await readText(releasesPath(repoRoot, seasonId))
  if (raw === null) throw new Error(`${seasonId} has no releases.json: publish the US list first.`)
  const releases = ReleaseListSchema.parse(JSON.parse(raw))

  const codes = orderMarkets([
    ...(await savedMarketCodes(repoRoot, seasonId)),
    ...(incoming ? [incoming.market] : []),
  ])
  if (codes.length === 0) {
    return {
      releases: stampReleases(releases, null),
      extras: null,
      lists: [],
      results: [],
      season: null,
    }
  }
  const inputs: MarketInput[] = []
  for (const code of codes) {
    const saved = await loadMarketList(repoRoot, seasonId, code)
    const revised = incoming?.market === code ? incoming : undefined
    const list = revised ? { ...revised, ids: saved?.ids ?? {}, renamed: saved?.renamed } : saved
    if (!list) continue
    inputs.push({
      list,
      overrides: await loadMarketOverrides(repoRoot, seasonId, code),
      ...(revised && saved ? { previousRows: saved.rows } : {}),
    })
  }
  const merged = mergeMarkets(releases, inputs, (await loadExtras(repoRoot, seasonId)) ?? [])
  const hasUk = (await readText(ukListPath(repoRoot, seasonId))) !== null
  const basedOn = Object.fromEntries(
    merged.lists.flatMap((l) => (l.basedOn ? [[l.market, l.basedOn]] : [])),
  )
  return {
    releases: stampReleases(releases, merged.soldIn),
    extras: merged.extras,
    lists: merged.lists,
    results: merged.results,
    season: {
      markets: orderMarkets(['us', ...(hasUk ? ['uk'] : []), ...codes]),
      extrasUrl: `${RAW_BASE}/${seasonId}/${EXTRAS_FILE}`,
      ...(Object.keys(basedOn).length > 0 ? { basedOn } : {}),
    },
  }
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * Write what `buildMarkets` worked out: the lists, `markets` in releases.json,
 * extras.json, and the season's fields in seasons.json and current.json.
 * Touches only files whose content changes, so a season without extra markets
 * keeps every byte. Stamps `contentUpdatedAt` on the current season when the
 * apps have something new to fetch. Returns whether they have.
 */
export async function writeMarkets(
  repoRoot: string,
  seasonId: string,
  built: BuiltMarkets,
  now: () => string = () => new Date().toISOString(),
): Promise<boolean> {
  const seasonsPath = resolve(repoRoot, 'seasons.json')
  const seasons = SeasonsListSchema.parse(JSON.parse((await readText(seasonsPath)) ?? '[]'))
  const season = seasons.find((s) => s.id === seasonId)
  // The apps find extras through the season object: without one, stop first.
  if (built.season && !season) {
    throw new Error(`${seasonId} isn't in seasons.json: register it first; nothing written.`)
  }
  let changed = false

  const path = releasesPath(repoRoot, seasonId)
  const onDisk = ReleaseListSchema.parse(JSON.parse((await readText(path)) ?? '[]'))
  if (!same(onDisk, ReleaseListSchema.parse(built.releases))) {
    await writeReleases(path, built.releases)
    changed = true
  }

  const extras = extrasPath(repoRoot, seasonId)
  const extrasBefore = await readText(extras)
  if (built.extras) {
    await writeExtras(extras, built.extras)
    changed ||= (await readText(extras)) !== extrasBefore
  } else if (extrasBefore !== null) {
    await unlink(extras)
    changed = true
  }
  for (const list of built.lists) await writeMarketList(repoRoot, seasonId, list)

  const fields = (s: Partial<SeasonMarketFields> | null): unknown[] => [
    s?.markets ?? null,
    s?.extrasUrl ?? null,
    s?.basedOn ?? null,
  ]
  if (season && !same(fields(season), fields(built.season))) {
    await writeSeasons(
      seasonsPath,
      seasons.map((s) => (s.id === seasonId ? stampSeason(s, built.season) : s)),
    )
  }
  const currentPath = resolve(repoRoot, 'current.json')
  const currentRaw = await readText(currentPath)
  if (currentRaw !== null) {
    const current = CurrentSeasonSchema.parse(JSON.parse(currentRaw))
    if (current.id === seasonId && (changed || !same(fields(current), fields(built.season)))) {
      await writeCurrent(currentPath, {
        ...stampSeason(current, built.season),
        contentUpdatedAt: now(),
      })
    }
  }
  return changed
}

/**
 * Re-apply every saved market list after something rewrote releases.json (a
 * US or UK revision, the daily refresh). Does nothing at all, not even a
 * write of the same bytes, for a season with no market lists and no trace of
 * one; for a season whose last list was removed, it restores the files as
 * they were before.
 */
export async function reapplyMarkets(
  repoRoot: string,
  seasonId: string,
  now?: () => string,
): Promise<MarketMergeResult[]> {
  const built = await buildMarkets(repoRoot, seasonId)
  await writeMarkets(repoRoot, seasonId, built, now)
  return built.results
}
