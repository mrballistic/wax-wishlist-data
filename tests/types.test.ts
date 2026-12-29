import { describe, expect, it } from 'vitest'

import {
  CurrentSeasonSchema,
  ExtraListSchema,
  ExtraSchema,
  MarketListSchema,
  MarketsRegistrySchema,
  RawReleaseSchema,
  ReleaseListSchema,
  ReleaseSchema,
  SeasonSchema,
  SeasonsListSchema,
  SeasonStatusSchema,
} from '../scripts/types.js'

const VALID_CURRENT = {
  id: '2026-april',
  label: 'April Drop 2026',
  date: '2026-04-18',
  status: 'upcoming' as const,
  releasesUrl:
    'https://raw.githubusercontent.com/mrballistic/wax-wishlist-data/main/releases/2026-april/releases.json',
  artBaseUrl:
    'https://raw.githubusercontent.com/mrballistic/wax-wishlist-data/main/releases/2026-april/art/',
}

const VALID_RELEASE = {
  id: '2026-april-001',
  artist: 'Azure Parallax',
  title: 'Low Tide at Dawn',
  label: 'Halcyon Pressing Co.',
  format: 'LP, 180g',
  category: 'Exclusive Release',
  description: 'Debut reissue.',
  discogsMasterId: 1048576,
  artFilename: '2026-april-001.jpg',
}

describe('SeasonStatusSchema', () => {
  it('accepts the three valid statuses', () => {
    expect(SeasonStatusSchema.parse('upcoming')).toBe('upcoming')
    expect(SeasonStatusSchema.parse('active')).toBe('active')
    expect(SeasonStatusSchema.parse('past')).toBe('past')
  })

  it('rejects unknown statuses', () => {
    expect(SeasonStatusSchema.safeParse('future').success).toBe(false)
  })
})

describe('CurrentSeasonSchema', () => {
  it('round-trips a valid payload', () => {
    const parsed = CurrentSeasonSchema.parse(VALID_CURRENT)
    expect(parsed).toEqual(VALID_CURRENT)
  })

  it('rejects a bad date format', () => {
    const bad = { ...VALID_CURRENT, date: '04/18/2026' }
    expect(CurrentSeasonSchema.safeParse(bad).success).toBe(false)
  })

  it('rejects a non-https url shape', () => {
    const bad = { ...VALID_CURRENT, releasesUrl: 'not-a-url' }
    expect(CurrentSeasonSchema.safeParse(bad).success).toBe(false)
  })

  it('rejects missing fields', () => {
    const bad = { ...VALID_CURRENT } as Record<string, unknown>
    delete bad['label']
    expect(CurrentSeasonSchema.safeParse(bad).success).toBe(false)
  })
})

describe('SeasonSchema / SeasonsListSchema', () => {
  it('round-trips an array with one entry', () => {
    const list = [VALID_CURRENT]
    const parsed = SeasonsListSchema.parse(list)
    expect(parsed).toHaveLength(1)
    expect(SeasonSchema.parse(VALID_CURRENT).id).toBe('2026-april')
  })
})

describe('ReleaseSchema / ReleaseListSchema', () => {
  it('round-trips a valid release', () => {
    expect(ReleaseSchema.parse(VALID_RELEASE)).toEqual(VALID_RELEASE)
  })

  it('allows null discogsMasterId and null artFilename', () => {
    const nullable = { ...VALID_RELEASE, discogsMasterId: null, artFilename: null }
    expect(ReleaseSchema.parse(nullable).discogsMasterId).toBeNull()
    expect(ReleaseSchema.parse(nullable).artFilename).toBeNull()
  })

  it('rejects a negative discogsMasterId', () => {
    const bad = { ...VALID_RELEASE, discogsMasterId: -1 }
    expect(ReleaseSchema.safeParse(bad).success).toBe(false)
  })

  it('rejects an empty artist string', () => {
    const bad = { ...VALID_RELEASE, artist: '' }
    expect(ReleaseSchema.safeParse(bad).success).toBe(false)
  })

  it('accepts an empty list', () => {
    expect(ReleaseListSchema.parse([])).toEqual([])
  })

  it('rejects a list with any invalid entry', () => {
    const list = [VALID_RELEASE, { ...VALID_RELEASE, id: '' }]
    expect(ReleaseListSchema.safeParse(list).success).toBe(false)
  })
})

describe('ReleaseSchema optional RSD fields', () => {
  const RICH = {
    ...VALID_RELEASE,
    tracklist: ['A1. One', 'B1. Two'],
    quantity: 2000,
    upc: '075678604034',
    rsdUrl: 'https://recordstoreday.com/Release/12345',
  }
  const fails = (extra: Record<string, unknown>): boolean =>
    !ReleaseSchema.safeParse({ ...VALID_RELEASE, ...extra }).success

  it('parses a release with all four new fields', () => {
    expect(ReleaseSchema.parse(RICH)).toEqual(RICH)
  })

  it('parses a release with none of them', () => {
    expect(ReleaseSchema.safeParse(VALID_RELEASE).success).toBe(true)
  })

  it('accepts an empty tracklist', () => {
    expect(ReleaseSchema.safeParse({ ...VALID_RELEASE, tracklist: [] }).success).toBe(true)
  })

  it('rejects an empty tracklist entry', () => {
    expect(fails({ tracklist: [''] })).toBe(true)
  })

  it('rejects quantity 0, -1 and 2.5; accepts null', () => {
    expect(fails({ quantity: 0 })).toBe(true)
    expect(fails({ quantity: -1 })).toBe(true)
    expect(fails({ quantity: 2.5 })).toBe(true)
    expect(fails({ quantity: null })).toBe(false)
  })

  it('validates upc as 8-14 digits or null', () => {
    expect(fails({ upc: '12ab' })).toBe(true)
    expect(fails({ upc: '1234567' })).toBe(true)
    expect(fails({ upc: '075678604034' })).toBe(false)
    expect(fails({ upc: null })).toBe(false)
  })

  it('validates rsdUrl as a URL or null', () => {
    expect(fails({ rsdUrl: 'not a url' })).toBe(true)
    expect(fails({ rsdUrl: null })).toBe(false)
  })

  it('still rejects unknown keys', () => {
    expect(fails({ extra: 1 })).toBe(true)
  })
})

describe('RawReleaseSchema', () => {
  it('accepts a raw release lacking enrichment fields', () => {
    const raw = {
      id: '2026-april-999',
      artist: 'Test Artist',
      title: 'Test Title',
      label: 'Test Label',
      format: '7"',
      category: 'RSD First',
      description: '',
    }
    expect(RawReleaseSchema.parse(raw).id).toBe('2026-april-999')
  })

  it('rejects presence of discogsMasterId on a raw release', () => {
    const bad = {
      id: 'x',
      artist: 'a',
      title: 't',
      label: 'l',
      format: 'f',
      category: 'c',
      description: '',
      discogsMasterId: 1,
    }
    expect(RawReleaseSchema.safeParse(bad).success).toBe(false)
  })
})

describe('markets (contract v4)', () => {
  const EXTRAS = 'https://example.com/extras.json'

  it('accepts markets and extrasUrl on a season only as a pair', () => {
    for (const schema of [SeasonSchema, CurrentSeasonSchema]) {
      const both = { ...VALID_CURRENT, markets: ['us', 'de'], extrasUrl: EXTRAS }
      expect(schema.parse(both)).toEqual(both)
      expect(schema.safeParse({ ...VALID_CURRENT, markets: ['us', 'de'] }).success).toBe(false)
      expect(schema.safeParse({ ...VALID_CURRENT, extrasUrl: EXTRAS }).success).toBe(false)
      expect(schema.safeParse({ ...VALID_CURRENT, other: 1 }).success).toBe(false)
    }
  })

  it('accepts markets on a release, but not an empty list or a malformed code', () => {
    const r = { ...VALID_RELEASE, markets: ['us', 'de'] }
    expect(ReleaseSchema.parse(r)).toEqual(r)
    expect(ReleaseSchema.safeParse({ ...VALID_RELEASE, markets: [] }).success).toBe(false)
    expect(ReleaseSchema.safeParse({ ...VALID_RELEASE, markets: ['DE'] }).success).toBe(false)
  })

  it('allows not-exclusive in extras.json and never in releases.json', () => {
    const extra = {
      ...VALID_RELEASE,
      category: 'not-exclusive',
      quantity: null,
      upc: null,
      markets: ['de'],
    }
    expect(ExtraSchema.parse(extra)).toEqual(extra)
    expect(ExtraListSchema.safeParse([{ ...extra, category: 'exclusive' }]).success).toBe(true)
    expect(ReleaseSchema.safeParse(extra).success).toBe(false)
    expect(ReleaseListSchema.safeParse([extra]).success).toBe(false)
  })

  it('holds extras to their own rules', () => {
    const extra = {
      ...VALID_RELEASE,
      category: 'exclusive',
      quantity: null,
      upc: null,
      markets: ['de'],
    }
    for (const bad of [
      { category: 'small-run' },
      { quantity: 5 },
      { upc: '075678604034' },
      { regions: ['us'] },
      { markets: undefined },
    ]) {
      expect(ExtraSchema.safeParse({ ...extra, ...bad }).success).toBe(false)
    }
  })

  it('never accepts an extra market in regions', () => {
    expect(ReleaseSchema.safeParse({ ...VALID_RELEASE, regions: ['de'] }).success).toBe(false)
  })

  it('needs uppercase country codes in the registry, and defaults a list’s ids', () => {
    const markets = [
      { code: 'us', countries: ['US'] },
      { code: 'uk', countries: ['GB'] },
    ]
    expect(MarketsRegistrySchema.safeParse({ version: 1, markets }).success).toBe(true)
    const lower = [{ code: 'us', countries: ['us'] }, markets[1]]
    expect(MarketsRegistrySchema.safeParse({ version: 1, markets: lower }).success).toBe(false)
    const list = {
      market: 'de',
      sourceUrl: 'https://example.com/list',
      fetchedAt: '2026-12-29T00:00:00.000Z',
      rows: [{ artist: 'A', title: 'T', label: '', format: 'LP' }],
    }
    expect(MarketListSchema.parse(list).ids).toEqual({})
  })
})
