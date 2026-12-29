import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { beforeEach, describe, expect, it } from 'vitest'

import { bundleMarkets } from '../../scripts/bundle-season.js'
import { ingestUk } from '../../scripts/ingest-uk.js'
import { buildMarkets, writeMarkets } from '../../scripts/markets/apply.js'
import { refreshSeason } from '../../scripts/refresh-season.js'
import { registerSeason } from '../../scripts/register-season.js'
import {
  CurrentSeasonSchema,
  type MarketRow,
  type Release,
  SeasonsListSchema,
  toRawRelease,
} from '../../scripts/types.js'
import { publishSeason } from '../../scripts/watch/publish.js'
import { DATA_ROOT, REPO_ROOT } from '../helpers/releases.js'
import { copySeason } from '../helpers/season-repo.js'

/**
 * FR-031: whatever rewrites releases.json, the markets data survives. The
 * season has a German list with 30 rows it shares and one extra.
 */
const SEASON = '2026-april'
let repo: string
let shared: Release[]
const dir = (...p: string[]): string => join(repo, 'releases', SEASON, ...p)
const releases = async (): Promise<Release[]> =>
  JSON.parse(await readFile(dir('releases.json'), 'utf8'))
const extras = async (): Promise<Release[]> =>
  JSON.parse(await readFile(dir('extras.json'), 'utf8'))
const inGermany = async (): Promise<string[]> =>
  (await releases()).filter((r) => r.markets?.includes('de')).map((r) => r.id)
const season = async () =>
  SeasonsListSchema.parse(JSON.parse(await readFile(join(repo, 'seasons.json'), 'utf8'))).find(
    (s) => s.id === SEASON,
  )

const quietUk = () => ({
  slugs: async () => [],
  page: async () => null,
  image: async () => Buffer.alloc(0),
})

beforeEach(async () => {
  repo = await copySeason(DATA_ROOT, SEASON)
  shared = (await releases()).slice(0, 30)
  const rows: MarketRow[] = [
    ...shared.map(({ artist, title, label, format }) => ({ artist, title, label, format })),
    { artist: 'Kraan', title: 'Aladin Tapes', label: '36Music', format: '2xLP' },
  ]
  const list = {
    market: 'de',
    sourceUrl: 'https://example.com/liste',
    fetchedAt: '2026-02-10T00:00:00.000Z',
    rows,
    ids: {},
  }
  await writeMarkets(repo, SEASON, await buildMarkets(repo, SEASON, list))
  expect(await inGermany()).toHaveLength(30)
})

describe('markets data survives', () => {
  it('a US revision, which can also add a former extra', async () => {
    const before = await releases()
    const added = {
      ...before[0],
      id: 'kraan-aladin-tapes',
      artist: 'Kraan',
      title: 'Aladin Tapes',
    } as Release
    const revised = [...before.slice(1), added].map(toRawRelease)
    await publishSeason(
      { repoRoot: repo, seasonId: SEASON, date: '2026-04-18', releases: revised },
      {
        enrich: async (rs) =>
          rs.map((r) => ({ ...r, discogsMasterId: null, artFilename: `${r.id}.jpg` })),
        fetchArt: async () => {},
        register: (id, date, label, root) => registerSeason(id, date, label, root),
        siteIndex: async () => null,
      },
    )
    const ids = await inGermany()
    expect(ids).toHaveLength(30)
    expect(ids).toContain('kraan-aladin-tapes')
    // The release the revision dropped is still on the German list.
    expect((await extras()).map((r) => r.id)).toEqual([before[0]?.id])
    // register-season rebuilds the season object, but not these fields.
    expect(await season()).toMatchObject({ markets: ['us', 'de'], extrasUrl: expect.any(String) })
  })

  it('a UK merge, which adds the UK to the season', async () => {
    const [first] = shared
    const rows = (await releases())
      .slice(0, 40)
      .map(({ artist, title, label, format }) => ({ artist, title, label, format }))
    await ingestUk(
      { repoRoot: repo, seasonId: SEASON, pdfUrl: 'https://example.com/uk.pdf' },
      {
        fetchPdf: async () => Buffer.from(''),
        parse: async () => [
          ...rows,
          { artist: 'Kraan', title: 'Aladin Tapes', label: 'L', format: 'LP' },
        ],
        discogs: async (rs) => rs,
        art: async () => {},
        log: () => {},
        ukSite: quietUk,
      },
    )
    const after = await releases()
    expect(after.find((r) => r.id === first?.id)?.markets).toEqual(['us', 'uk', 'de'])
    // Britain has it too now: one release, moved to releases.json.
    expect(after.find((r) => r.id === 'kraan-aladin-tapes')).toMatchObject({
      regions: ['uk'],
      markets: ['uk', 'de'],
    })
    expect(await extras()).toEqual([])
    expect((await season())?.markets).toEqual(['us', 'uk', 'de'])
  })

  it('the daily refresh, which neither searches for extras nor changes them', async () => {
    const before = await readFile(dir('extras.json'), 'utf8')
    const looked: string[] = []
    await refreshSeason(
      { repoRoot: repo, seasonId: SEASON },
      {
        siteIndex: async () => null,
        discogs: async (rs) => {
          looked.push(...rs.map((r) => r.id))
          return rs.map((r) => ({ ...r, discogsMasterId: 9 }))
        },
        art: async ({ releases: rs }) => {
          looked.push(...rs.map((r) => r.id))
        },
        ukSite: quietUk,
      },
    )
    expect(looked.length).toBeGreaterThan(0)
    expect(looked).not.toContain('kraan-aladin-tapes')
    expect(await inGermany()).toHaveLength(30)
    expect(await readFile(dir('extras.json'), 'utf8')).toBe(before)
  })
})

describe('registerSeason', () => {
  it('keeps market fields in current.json too, and adds none to a season without them', async () => {
    const now = () => '2026-12-29T00:00:00.000Z'
    const { registered } = await registerSeason(SEASON, '2099-04-18', undefined, repo, now)
    expect(registered.markets).toEqual(['us', 'de'])
    const current = JSON.parse(await readFile(join(repo, 'current.json'), 'utf8'))
    expect(CurrentSeasonSchema.parse(current).markets).toEqual(['us', 'de'])
    const plain = await registerSeason('2099-november', '2099-11-27', undefined, repo, now)
    expect(Object.keys(plain.registered)).not.toContain('markets')
  })
})

describe('bundleMarkets', () => {
  it('copies markets.json, and extras.json only when the season has one', async () => {
    const dest = join(repo, 'bundle')
    await writeFile(
      join(repo, 'markets.json'),
      await readFile(join(REPO_ROOT, 'markets.json'), 'utf8'),
    )
    expect(await bundleMarkets(repo, SEASON, dest)).toHaveLength(2)
    expect(await readFile(join(dest, 'extras.json'), 'utf8')).toBe(
      await readFile(dir('extras.json'), 'utf8'),
    )
    expect(await readFile(join(dest, 'markets.json'), 'utf8')).toContain('"de"')
    // Another season without extras must not leave this one's behind.
    await mkdir(join(repo, 'releases', '2025-april'))
    expect(await bundleMarkets(repo, '2025-april', dest)).toHaveLength(1)
    await expect(readFile(join(dest, 'extras.json'))).rejects.toThrow(/ENOENT/)
  })
})
