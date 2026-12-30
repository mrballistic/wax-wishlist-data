import { readdirSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { beforeAll, describe, expect, it, vi } from 'vitest'

import { buildMarkets, reapplyMarkets, writeMarkets } from '../../scripts/markets/apply.js'
import { parseGermanList } from '../../scripts/markets/de/parse.js'
import { checkSeasonMarkets } from '../../scripts/markets/registry.js'
import {
  CurrentSeasonSchema,
  ExtraListSchema,
  type MarketList,
  MarketsRegistrySchema,
  type Release,
  ReleaseListSchema,
  SeasonsListSchema,
} from '../../scripts/types.js'
import { DATA_ROOT, REPO_ROOT } from '../helpers/releases.js'
import { copySeason, snapshot } from '../helpers/season-repo.js'

// Whole seasons against a 503-row list: 2 seconds each here, more on CI.
vi.setConfig({ testTimeout: 30_000 })

const NOW = '2027-02-10T15:31:02.000Z'
const now = (): string => NOW

/** 2026's real German lists. */
let april: MarketList
let friday: MarketList
beforeAll(async () => {
  const load = async (file: string): Promise<MarketList> => ({
    market: 'de',
    sourceUrl: `https://www.recordstoredaygermany.de/${file}`,
    fetchedAt: NOW,
    rows: parseGermanList(await readFile(join(REPO_ROOT, 'tests/fixtures/markets', file), 'utf8'))
      .rows,
    ids: {},
  })
  april = await load('de-2026.html')
  friday = await load('de-2026-black-friday.html')
})

const merge = async (repo: string, seasonId: string, list: MarketList): Promise<void> => {
  await writeMarkets(repo, seasonId, await buildMarkets(repo, seasonId, list), now)
}
const parse = async (path: string): Promise<Record<string, unknown>[]> =>
  JSON.parse(await readFile(path, 'utf8'))
const without = (rows: Record<string, unknown>[], ...keys: string[]): Record<string, unknown>[] =>
  rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k))))

/** A copy of a season, registered in seasons.json (the frozen snapshot predates 2026-november). */
const registered = async (seasonId: string, root = DATA_ROOT): Promise<string> => {
  const repo = await copySeason(root, seasonId)
  const path = join(repo, 'seasons.json')
  const seasons = await parse(path)
  if (!seasons.some((s) => s['id'] === seasonId)) {
    const next = [{ ...seasons[0], id: seasonId }, ...seasons]
    await writeFile(path, `${JSON.stringify(next, null, 2)}\n`)
  }
  return repo
}

/**
 * What shipped apps read must not change (G2, FR-005, FR-024). Unlike other
 * tests this one also reads the live files, because they are what the promise
 * is about; it asserts nothing about their contents, so new data can't break it.
 */
const ROOTS = [
  { name: 'live', root: REPO_ROOT },
  { name: 'frozen', root: DATA_ROOT },
]
const SEASONS = ROOTS.flatMap(({ name, root }) =>
  readdirSync(join(root, 'releases')).map((seasonId) => ({ name, root, seasonId })),
)

describe.each(SEASONS)('shipped apps, $name $seasonId', ({ root, seasonId }) => {
  /** A copy as it is (or was) before any extra market. */
  const v3Copy = async (): Promise<string> => {
    const repo = await registered(seasonId, root)
    const markets = join(repo, 'releases', seasonId, 'markets')
    if (Object.keys(await snapshot(repo)).some((f) => f.includes('/markets/'))) {
      await rm(markets, { recursive: true })
      await reapplyMarkets(repo, seasonId, now)
    }
    return repo
  }

  it('leaves every byte alone when no extra market is merged', async () => {
    const repo = await v3Copy()
    const before = await snapshot(repo)
    expect(await reapplyMarkets(repo, seasonId, now)).toEqual([])
    expect(await snapshot(repo)).toEqual(before)
  })

  it('adds only `markets` to releases.json, and takes it away without a trace', async () => {
    const repo = await v3Copy()
    const before = await snapshot(repo)
    const path = join(repo, 'releases', seasonId, 'releases.json')
    const list = seasonId.endsWith('april') ? april : friday

    await merge(repo, seasonId, list)
    const v4 = await parse(path)
    expect(v4.every((r) => Array.isArray(r['markets']))).toBe(true)
    expect(`${JSON.stringify(without(v4, 'markets'), null, 2)}\n`).toBe(
      before[`releases/${seasonId}/releases.json`],
    )
    // Nor may the season objects change in any field an old app knows.
    const seasons = await parse(join(repo, 'seasons.json'))
    expect(`${JSON.stringify(without(seasons, 'markets', 'extrasUrl'), null, 2)}\n`).toBe(
      before['seasons.json'],
    )

    await rm(join(repo, 'releases', seasonId, 'markets'), { recursive: true })
    await reapplyMarkets(repo, seasonId, now)
    const after = await snapshot(repo)
    const stamp = /\n {2}"contentUpdatedAt": "[^"]*"/
    expect({ ...after, 'current.json': after['current.json']?.replace(stamp, '') }).toEqual({
      ...before,
      'current.json': before['current.json']?.replace(stamp, ''),
    })
  })
})

describe('a merged season', () => {
  const APRIL = '2026-april'
  const FRIDAY = '2026-november'
  const load = async (repo: string, seasonId: string) => {
    const dir = join(repo, 'releases', seasonId)
    const releases = ReleaseListSchema.parse(await parse(join(dir, 'releases.json')))
    const extras = ExtraListSchema.parse(await parse(join(dir, 'extras.json')))
    const seasons = SeasonsListSchema.parse(await parse(join(repo, 'seasons.json')))
    return { releases, extras, season: seasons.find((s) => s.id === seasonId) }
  }

  it.each([
    [APRIL, 240, 264],
    [FRIDAY, 111, 28],
  ])('%s with the German list is consistent', async (seasonId, matched, extra) => {
    const repo = await registered(seasonId)
    await merge(repo, seasonId, seasonId === APRIL ? april : friday)
    const { releases, extras, season } = await load(repo, seasonId)
    expect(releases.filter((r) => r.markets?.includes('de'))).toHaveLength(matched)
    expect(extras).toHaveLength(extra)
    expect(season).toMatchObject({
      markets: ['us', 'de'],
      extrasUrl: `https://raw.githubusercontent.com/mrballistic/wax-wishlist-data/main/releases/${seasonId}/extras.json`,
    })
    const registry = MarketsRegistrySchema.parse(
      JSON.parse(await readFile(join(REPO_ROOT, 'markets.json'), 'utf8')),
    )
    expect(
      checkSeasonMarkets(
        { season, releases, extras, hasUk: false, lists: [{ market: 'de' }] },
        registry,
      ),
    ).toEqual([])
    // No region code other than us/uk, in any file (FR-008).
    for (const r of releases) expect(r.regions ?? []).not.toContain('de')
    // The one row marked not exclusive is the US list's 2xCD, still exclusive there.
    if (seasonId === APRIL) {
      expect(
        releases.find((r) => r.artist === 'Pink Floyd' && r.format === '2 x CD'),
      ).toMatchObject({
        category: 'exclusive',
        markets: ['us', 'de'],
      })
    }
  })

  it('keeps an extra’s id, cover slot and Discogs id when the list corrects its format, twice', async () => {
    const repo = await registered(APRIL)
    await merge(repo, APRIL, april)
    const find = async () =>
      (await load(repo, APRIL)).extras.filter((e) => e.title === 'Lost in Sound')
    const before = await find()
    expect(before).toMatchObject([{ id: 'yusef-lateef-lost-in-sound', format: '2xLP' }])
    for (const format of ['LP (red)', '2xLP (red)']) {
      const rows = april.rows.map((r) => (r.title === 'Lost in Sound' ? { ...r, format } : r))
      await merge(repo, APRIL, { ...april, rows })
      expect(await find()).toEqual(before.map((e) => ({ ...e, format })))
    }
  })

  it('writes nothing new the second time, and stamps current.json only on a change', async () => {
    const repo = await registered(FRIDAY)
    const currentPath = join(repo, 'current.json')
    const current = CurrentSeasonSchema.parse(JSON.parse(await readFile(currentPath, 'utf8')))
    await writeFile(currentPath, `${JSON.stringify({ ...current, id: FRIDAY }, null, 2)}\n`)
    await merge(repo, FRIDAY, friday)
    const first = await snapshot(repo)
    expect(JSON.parse(first['current.json'] ?? '')).toMatchObject({
      contentUpdatedAt: NOW,
      markets: ['us', 'de'],
    })
    await reapplyMarkets(repo, FRIDAY, () => '2030-01-01T00:00:00.000Z')
    expect(await snapshot(repo)).toEqual(first)
  })

  it('tells the apps when a revision adds the “not exclusive” marker, and changes nothing else', async () => {
    const repo = await registered(FRIDAY)
    const currentPath = join(repo, 'current.json')
    const current = JSON.parse(await readFile(currentPath, 'utf8'))
    await writeFile(currentPath, JSON.stringify({ ...current, id: FRIDAY }))
    await merge(repo, FRIDAY, friday)
    const before = await load(repo, FRIDAY)

    const later = '2027-02-11T15:31:02.000Z'
    const rows = friday.rows.map((r) => ({ ...r, notExclusive: true as const }))
    const built = await buildMarkets(repo, FRIDAY, { ...friday, rows })
    await writeMarkets(repo, FRIDAY, built, () => later)
    const after = await load(repo, FRIDAY)
    expect(after.releases).toEqual(before.releases)
    expect(after.extras).toEqual(before.extras.map((e) => ({ ...e, category: 'not-exclusive' })))
    expect(JSON.parse(await readFile(currentPath, 'utf8')).contentUpdatedAt).toBe(later)
  })

  it('doesn’t touch current.json for another season', async () => {
    const repo = await registered('2025-april')
    const before = (await snapshot(repo))['current.json']
    await merge(repo, '2025-april', april)
    expect((await snapshot(repo))['current.json']).toBe(before)
  })

  it('covers the UK when the season has a UK list, and marks a UK exclusive Germany also has', async () => {
    const repo = await registered(FRIDAY)
    const dir = join(repo, 'releases', FRIDAY)
    const uk: Release = {
      id: 'falco-nachtflug',
      artist: 'Falco',
      title: 'Nachtflug',
      label: 'L',
      format: 'LP',
      category: 'exclusive',
      description: '',
      discogsMasterId: null,
      artFilename: 'falco-nachtflug.jpg',
      regions: ['uk'],
    }
    const us = (await parse(join(dir, 'releases.json'))).map((r) => ({ ...r, regions: ['us'] }))
    await writeFile(join(dir, 'releases.json'), JSON.stringify([...us, uk]))
    await writeFile(join(dir, 'uk.json'), '{}')
    await merge(repo, FRIDAY, friday)
    const { releases, season } = await load(repo, FRIDAY)
    expect(season?.markets).toEqual(['us', 'uk', 'de'])
    expect(releases.find((r) => r.id === uk.id)).toMatchObject({
      regions: ['uk'],
      markets: ['uk', 'de'],
    })
  })

  it('writes nothing for a season that isn’t registered', async () => {
    const repo = await copySeason(DATA_ROOT, FRIDAY)
    const before = await snapshot(repo)
    await expect(merge(repo, FRIDAY, friday)).rejects.toThrow(/register it first/)
    expect(await snapshot(repo)).toEqual(before)
  })

  it('needs the US list published first', async () => {
    const repo = await registered(FRIDAY)
    await expect(buildMarkets(repo, '2027-april', april)).rejects.toThrow(
      /publish the US list first/,
    )
  })
})
