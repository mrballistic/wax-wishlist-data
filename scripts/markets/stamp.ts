import type { Region, Release, Season } from '../types.js'

/** Markets whose releases live in releases.json. Every other market is an extra market. */
export const CORE_MARKETS: readonly string[] = ['us', 'uk']

/** `us`, `uk`, then the rest alphabetically; duplicates dropped. */
export function orderMarkets(codes: Iterable<string>): string[] {
  const all = new Set(codes)
  return [
    ...CORE_MARKETS.filter((c) => all.has(c)),
    ...[...all].filter((c) => !CORE_MARKETS.includes(c)).sort(),
  ]
}

/** The core markets a release is on: its `regions`, or just the US when it has none. */
export const coreMarkets = (r: Pick<Release, 'regions'>): string[] => r.regions ?? ['us']

/**
 * Put `markets` on every release of releases.json: its core codes plus each
 * extra market with a row matched to it. With no extra market merged
 * (`soldIn` null), take `markets` off again, which leaves the releases exactly
 * as they were before any market was added.
 */
export function stampReleases(
  releases: Release[],
  soldIn: ReadonlyMap<string, readonly string[]> | null,
): Release[] {
  return releases.map((r) => {
    if (soldIn) {
      return { ...r, markets: orderMarkets([...coreMarkets(r), ...(soldIn.get(r.id) ?? [])]) }
    }
    if (r.markets === undefined) return r
    const bare = { ...r }
    delete bare.markets
    return bare
  })
}

/** What an extra market adds to the season object. */
export interface SeasonMarketFields {
  markets: string[]
  extrasUrl: string
  basedOn?: Record<string, Region>
}

/** The season object with its market fields set, or removed when `fields` is null. */
export function stampSeason<T extends Season>(season: T, fields: SeasonMarketFields | null): T {
  const bare = { ...season }
  delete bare.markets
  delete bare.extrasUrl
  delete bare.basedOn
  return { ...bare, ...fields }
}
