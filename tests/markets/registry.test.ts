import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { ADAPTERS, adapterFor } from '../../scripts/markets/index.js'
import {
  checkRegistry,
  checkSeasonMarkets,
  type SeasonFiles,
} from '../../scripts/markets/registry.js'
import {
  ExtraListSchema,
  type MarketsRegistry,
  MarketsRegistrySchema,
  type Release,
  ReleaseListSchema,
  SeasonSchema,
} from '../../scripts/types.js'
import { REPO_ROOT } from '../helpers/releases.js'

const REGISTRY: MarketsRegistry = {
  version: 1,
  markets: [
    { code: 'us', countries: ['US'] },
    { code: 'uk', countries: ['GB', 'IE'] },
    { code: 'de', countries: ['DE', 'AT'] },
  ],
}

describe('markets.json', () => {
  it('is valid, covers every adapter, and puts Ireland on the UK list', async () => {
    const registry = MarketsRegistrySchema.parse(
      JSON.parse(await readFile(join(REPO_ROOT, 'markets.json'), 'utf8')),
    )
    expect(checkRegistry(registry)).toEqual([])
    const countries = Object.fromEntries(registry.markets.map((m) => [m.code, m.countries]))
    expect(countries).toMatchObject({
      us: ['US'],
      uk: ['GB', 'IM', 'JE', 'GG', 'IE'],
      de: ['DE', 'AT', 'CH'],
      ca: ['CA'],
    })
    for (const { code } of ADAPTERS) expect(countries).toHaveProperty(code)
  })

  it('may not list a country or a code twice, or lack a core market', () => {
    const [us, , de] = REGISTRY.markets as [never, never, never]
    expect(
      checkRegistry({
        version: 1,
        markets: [us, de, { code: 'de', countries: ['CH'] }, { code: 'it', countries: ['AT'] }],
      }),
    ).toEqual([
      'market uk is missing',
      'market de is listed twice',
      'country AT is in both de and it',
    ])
  })

  it('names the adapters there are when asked for another', () => {
    expect(adapterFor('de').code).toBe('de')
    expect(() => adapterFor('fr')).toThrow(/No adapter for market "fr" \(have: ca, de\)/)
  })
})

describe('checkSeasonMarkets', () => {
  const release = (over: Partial<Release> = {}): Release => ({
    id: 'a',
    artist: 'A',
    title: 'T',
    label: 'L',
    format: 'LP',
    category: 'exclusive',
    description: '',
    discogsMasterId: null,
    artFilename: 'a.jpg',
    ...over,
  })
  const extra = (over: Partial<Release> = {}): Release =>
    release({ id: 'x', quantity: null, upc: null, markets: ['de'], ...over })
  const good: SeasonFiles = {
    season: {
      id: '2027-april',
      label: 'April Drop 2027',
      date: '2027-04-17',
      status: 'upcoming',
      releasesUrl: 'https://example.com/r.json',
      artBaseUrl: 'https://example.com/art/',
      markets: ['us', 'uk', 'de'],
      extrasUrl: 'https://example.com/extras.json',
    },
    releases: [
      release({ regions: ['us', 'uk'], markets: ['us', 'uk'] }),
      release({ id: 'b', regions: ['uk'], markets: ['uk', 'de'] }),
    ],
    extras: [extra()],
    hasUk: true,
    lists: [{ market: 'de' }],
  }
  const check = (over: Partial<SeasonFiles>): string =>
    checkSeasonMarkets({ ...good, ...over }, REGISTRY).join('\n')

  it('passes a consistent v4 season, with or without extras or regions', () => {
    expect(check({})).toBe('')
    expect(check({ extras: [] })).toBe('')
    const season = good.season && { ...good.season, markets: ['us', 'de'] }
    expect(check({ hasUk: false, season, releases: [release({ markets: ['us', 'de'] })] })).toBe('')
  })

  it('accepts not-exclusive on an extra, and nowhere in releases.json, v3 or v4', () => {
    expect(check({ extras: [extra({ category: 'not-exclusive' })] })).toBe('')
    const stray = { category: 'not-exclusive' }
    const want = /releases.json: a is not-exclusive, which only extras can be/
    expect(check({ releases: [release({ ...stray, regions: ['us'], markets: ['us'] })] })).toMatch(
      want,
    )
    expect(
      check({ lists: [], extras: null, season: undefined, releases: [release(stray)] }),
    ).toMatch(want)
  })

  it('passes a v3 season, but not one with leftovers', () => {
    const v3 = { lists: [], extras: null, season: undefined, releases: [release()] }
    expect(check(v3)).toBe('')
    expect(check({ ...v3, season: good.season })).toMatch(/season has markets but no list/)
    expect(check({ ...v3, extras: [] })).toMatch(/extras.json exists but no list/)
    expect(check({ ...v3, releases: good.releases })).toMatch(/a has markets but no list/)
  })

  it.each<[string, Partial<SeasonFiles>, RegExp]>([
    ['season not registered', { season: undefined }, /isn’t in seasons.json/],
    ['season markets wrong', { hasUk: false }, /markets is \[us,uk,de\], expected \[us,de\]/],
    [
      'market not in registry',
      { lists: [{ market: 'de' }, { market: 'fr' }] },
      /market fr isn’t in markets.json/,
    ],
    ['no extras.json', { extras: null }, /no extras.json/],
    ['release without markets', { releases: [release()] }, /releases.json: a has no markets/],
    [
      'core codes differ from regions',
      { releases: [release({ regions: ['us'], markets: ['us', 'uk'] })] },
      /markets \[us,uk\] but regions \[us\]/,
    ],
    [
      'no regions means US',
      { releases: [release({ markets: ['us', 'uk'] })] },
      /but regions \[us\]/,
    ],
    [
      'market the season lacks',
      { extras: [extra({ markets: ['fr'] })] },
      /x is in fr, which the season doesn’t cover/,
    ],
    [
      'out of order',
      { releases: [release({ regions: ['us'], markets: ['de', 'us'] })] },
      /out of order/,
    ],
    ['id in both files', { extras: [extra({ id: 'b' })] }, /b has the same id/],
    [
      'core release in extras',
      { extras: [extra({ markets: ['us', 'de'] })] },
      /belongs in releases.json/,
    ],
    ['regions on an extra', { extras: [extra({ regions: ['us'] })] }, /x has regions/],
    [
      'an extra with a core category',
      { extras: [extra({ category: 'small-run' })] },
      /category exclusive or not-exclusive/,
    ],
    ['an extra with a quantity', { extras: [extra({ quantity: 5 })] }, /null quantity and upc/],
  ])('fails on: %s', (_, over, want) => expect(check(over)).toMatch(want))
})

/** docs/samples holds what the apps test against, so it has to be valid v4 data. */
describe('the published samples', () => {
  const sample = async (dir: string, file: string) =>
    JSON.parse(await readFile(join(REPO_ROOT, 'docs/samples', dir, file), 'utf8'))

  it.each([
    ['2026-april-with-de', false],
    ['2026-november-with-de', true],
  ])('%s', async (dir, hasUk) => {
    const files = {
      season: SeasonSchema.parse(await sample(dir, 'season.json')),
      releases: ReleaseListSchema.parse(await sample(dir, 'releases.json')),
      extras: ExtraListSchema.parse(await sample(dir, 'extras.json')),
      hasUk,
      lists: [{ market: 'de' }],
    }
    expect(checkSeasonMarkets(files, REGISTRY)).toEqual([])
    expect(files.extras.length).toBeGreaterThan(0)
  })
})
