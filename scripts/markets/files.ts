import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import {
  type MarketList,
  MarketListSchema,
  type MarketOverrides,
  MarketOverridesSchema,
  type Release,
  ReleaseListSchema,
} from '../types.js'

export const EXTRAS_FILE = 'extras.json'
export const MARKETS_DIR = 'markets'

const seasonPath = (repoRoot: string, seasonId: string, ...rest: string[]): string =>
  resolve(repoRoot, 'releases', seasonId, ...rest)

export const releasesPath = (repoRoot: string, seasonId: string): string =>
  seasonPath(repoRoot, seasonId, 'releases.json')
export const extrasPath = (repoRoot: string, seasonId: string): string =>
  seasonPath(repoRoot, seasonId, EXTRAS_FILE)
export const marketListPath = (repoRoot: string, seasonId: string, code: string): string =>
  seasonPath(repoRoot, seasonId, MARKETS_DIR, `${code}.json`)
export const marketOverridesPath = (repoRoot: string, seasonId: string, code: string): string =>
  seasonPath(repoRoot, seasonId, MARKETS_DIR, `${code}-overrides.json`)

/** The file's text, or null when it doesn't exist. */
export async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/** The season's extras; null when it has no extras.json. */
export async function loadExtras(repoRoot: string, seasonId: string): Promise<Release[] | null> {
  const raw = await readText(extrasPath(repoRoot, seasonId))
  return raw === null ? null : ReleaseListSchema.parse(JSON.parse(raw))
}

/** Codes of the markets with a saved list, alphabetically. */
export async function savedMarketCodes(repoRoot: string, seasonId: string): Promise<string[]> {
  let names: string[]
  try {
    names = await readdir(seasonPath(repoRoot, seasonId, MARKETS_DIR))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  return names
    .map((n) => /^([a-z]{2,3})\.json$/.exec(n)?.[1])
    .filter((c): c is string => c !== undefined)
    .sort()
}

/** A market's saved list, or null when the season has none. */
export async function loadMarketList(
  repoRoot: string,
  seasonId: string,
  code: string,
): Promise<MarketList | null> {
  const raw = await readText(marketListPath(repoRoot, seasonId, code))
  if (raw === null) return null
  const list = MarketListSchema.parse(JSON.parse(raw))
  if (list.market !== code) throw new Error(`markets/${code}.json holds market "${list.market}"`)
  return list
}

/** A market's hand fixes; empty when the file is absent. */
export async function loadMarketOverrides(
  repoRoot: string,
  seasonId: string,
  code: string,
): Promise<MarketOverrides> {
  const raw = await readText(marketOverridesPath(repoRoot, seasonId, code))
  return MarketOverridesSchema.parse(raw === null ? {} : JSON.parse(raw))
}

/** Write the list unless the file already holds exactly this. */
export async function writeMarketList(
  repoRoot: string,
  seasonId: string,
  list: MarketList,
): Promise<void> {
  const path = marketListPath(repoRoot, seasonId, list.market)
  const next = `${JSON.stringify(MarketListSchema.parse(list), null, 2)}\n`
  if ((await readText(path)) === next) return
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, next, 'utf8')
}
