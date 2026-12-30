import {
  type MarketList,
  type MarketsRegistry,
  NOT_EXCLUSIVE,
  type Release,
  type Season,
} from '../types.js'

import { CORE_MARKETS, coreMarkets, orderMarkets } from './stamp.js'

export const MARKETS_FILE = 'markets.json'

const same = (a: readonly string[], b: readonly string[]): boolean => a.join() === b.join()

/** What's wrong with markets.json beyond its shape. */
export function checkRegistry(registry: MarketsRegistry): string[] {
  const problems: string[] = []
  const codes = registry.markets.map((m) => m.code)
  for (const code of CORE_MARKETS)
    if (!codes.includes(code)) problems.push(`market ${code} is missing`)
  for (const code of new Set(codes.filter((c, i) => codes.indexOf(c) !== i))) {
    problems.push(`market ${code} is listed twice`)
  }
  const owner = new Map<string, string>()
  for (const { code, countries } of registry.markets) {
    for (const country of countries) {
      const other = owner.get(country)
      if (other !== undefined) problems.push(`country ${country} is in both ${other} and ${code}`)
      owner.set(country, code)
    }
  }
  return problems
}

export interface SeasonFiles {
  season: Season | undefined
  releases: Release[]
  /** Null when the season has no extras.json. */
  extras: Release[] | null
  hasUk: boolean
  /** The saved markets/<code>.json files. */
  lists: Pick<MarketList, 'market' | 'basedOn'>[]
}

/**
 * Whether a season's files agree with each other about its markets. The rules
 * protect shipped apps as much as new ones: a season is either entirely
 * without market data or entirely with it.
 */
export function checkSeasonMarkets(files: SeasonFiles, registry: MarketsRegistry): string[] {
  const { season, releases, extras, hasUk } = files
  const lists = files.lists.map((l) => l.market)
  const problems = releases
    .filter((r) => r.category === NOT_EXCLUSIVE)
    .map((r) => `releases.json: ${r.id} is ${NOT_EXCLUSIVE}, which only extras can be`)

  if (lists.length === 0) {
    if (season?.markets) problems.push('the season has markets but no list is saved in markets/')
    if (extras) problems.push('extras.json exists but no list is saved in markets/')
    const stray = releases.find((r) => r.markets)
    if (stray) problems.push(`${stray.id} has markets but no list is saved in markets/`)
    return problems
  }

  const expected = orderMarkets(['us', ...(hasUk ? ['uk'] : []), ...lists])
  if (!season) problems.push('has market lists but isn’t in seasons.json')
  else if (!same(season.markets ?? [], expected)) {
    problems.push(`markets is [${season.markets ?? ''}], expected [${expected}]`)
  }
  const based = files.lists.flatMap((l) => (l.basedOn ? [{ ...l, base: l.basedOn }] : []))
  const want = based.map((l) => `${l.market}: ${l.base}`).sort()
  const have = Object.entries(season?.basedOn ?? {})
    .map(([market, base]) => `${market}: ${base}`)
    .sort()
  if (season && !same(have, want)) problems.push(`basedOn is {${have}}, expected {${want}}`)
  for (const { market, base } of based) {
    const without = releases.find(
      (r) => coreMarkets(r).includes(base) && !r.markets?.includes(market),
    )
    if (without) {
      problems.push(
        `releases.json: ${without.id} is in ${base} but not in ${market}, whose list is based on it`,
      )
    }
  }
  const published = new Set(registry.markets.map((m) => m.code))
  for (const code of expected) {
    if (!published.has(code)) problems.push(`market ${code} isn’t in ${MARKETS_FILE}`)
  }

  if (!extras) problems.push('has market lists but no extras.json')
  const seen = new Set<string>()
  const check = (r: Release, file: string): string[] => {
    const at = `${file}: ${r.id}`
    if (seen.has(r.id)) problems.push(`${at} has the same id as another release`)
    seen.add(r.id)
    const markets = r.markets ?? []
    if (markets.length === 0) problems.push(`${at} has no markets`)
    for (const code of markets) {
      if (!expected.includes(code))
        problems.push(`${at} is in ${code}, which the season doesn’t cover`)
    }
    if (!same(markets, orderMarkets(markets))) problems.push(`${at} has markets out of order`)
    return markets.filter((c) => CORE_MARKETS.includes(c))
  }
  for (const r of releases) {
    const core = check(r, 'releases.json')
    if (!same(core, orderMarkets(coreMarkets(r)))) {
      problems.push(
        `releases.json: ${r.id} has markets [${r.markets ?? ''}] but regions [${coreMarkets(r)}]`,
      )
    }
  }
  for (const r of extras ?? []) {
    if (check(r, 'extras.json').length > 0) {
      problems.push(`extras.json: ${r.id} is sold in a core market, so it belongs in releases.json`)
    }
    if (r.regions !== undefined) problems.push(`extras.json: ${r.id} has regions`)
    if (
      !['exclusive', NOT_EXCLUSIVE].includes(r.category) ||
      r.quantity !== null ||
      r.upc !== null
    ) {
      problems.push(
        `extras.json: ${r.id} must have category exclusive or ${NOT_EXCLUSIVE}, and null quantity and upc`,
      )
    }
  }
  return problems
}
