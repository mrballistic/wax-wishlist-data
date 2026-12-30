import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fillMarkets, type FillMarketsDeps } from '../scripts/fill-markets.js'
import { buildMarkets, writeMarkets } from '../scripts/markets/apply.js'
import { loadCoverLog, sha256 } from '../scripts/markets/cover-log.js'
import { fillMarketCovers } from '../scripts/markets/covers.js'
import type { MarketMergeResult } from '../scripts/markets/merge.js'
import { removeMarketCovers } from '../scripts/remove-market-covers.js'
import type { Extra, Release } from '../scripts/types.js'

import { DATA_ROOT } from './helpers/releases.js'
import { copySeason, snapshot } from './helpers/season-repo.js'

const SEASON = '2026-april'
let repo: string
const dir = (...p: string[]): string => join(repo, 'releases', SEASON, ...p)
const extras = async (): Promise<Extra[]> => JSON.parse(await readFile(dir('extras.json'), 'utf8'))

beforeEach(async () => {
  repo = await copySeason(DATA_ROOT, SEASON)
})

describe('fillMarkets', () => {
  const COUNT = 45
  const merge = async (): Promise<void> => {
    const rows = Array.from({ length: COUNT }, (_, i) => ({
      artist: `Kapelle${i}`,
      title: `Lied${i}`,
      label: 'Lab',
      format: 'LP',
    }))
    const list = {
      market: 'de',
      sourceUrl: 'https://example.com/liste',
      fetchedAt: '2026-02-10T00:00:00.000Z',
      rows,
      ids: {},
    }
    await writeMarkets(repo, SEASON, await buildMarkets(repo, SEASON, list))
  }
  /** A clock on which each Discogs batch takes ten minutes. */
  const deps = () => {
    let minutes = 0
    return {
      discogs: vi.fn(async (rs: Release[]) => {
        minutes += 10
        return rs.map((r) => ({ ...r, discogsMasterId: 777 }))
      }),
      covers: vi.fn(async () => []),
      art: vi.fn<FillMarketsDeps['art']>(async () => {}),
      clock: () => minutes * 60_000,
      log: vi.fn(),
    } satisfies Partial<FillMarketsDeps>
  }
  const known = async (): Promise<number> =>
    (await extras()).filter((r) => r.discogsMasterId !== null).length

  it('stops at its time limit, keeps what it found, and carries on next time', async () => {
    await merge()
    const first = deps()
    expect(await fillMarkets({ repoRoot: repo, seasonId: SEASON, minutes: 15 }, first)).toEqual({
      finished: false,
    })
    expect(await known()).toBe(40)
    expect(first.art).not.toHaveBeenCalled()
    const second = deps()
    expect(await fillMarkets({ repoRoot: repo, seasonId: SEASON, minutes: 15 }, second)).toEqual({
      finished: true,
    })
    expect(second.discogs.mock.calls.flatMap(([rs]) => rs)).toHaveLength(5)
    expect(await known()).toBe(COUNT)
  })

  it('takes the list’s covers before the cascade, which sees extras only', async () => {
    await merge()
    const d = deps()
    await fillMarkets({ repoRoot: repo, seasonId: SEASON }, d)
    expect(d.covers.mock.invocationCallOrder[0]).toBeLessThan(
      d.art.mock.invocationCallOrder[0] ?? 0,
    )
    const ids = d.art.mock.calls.flatMap(([o]) => o.extras.map((r) => r.id))
    expect(new Set(ids)).toEqual(new Set((await extras()).map((r) => r.id)))
  })

  it('takes covers we may use only as a last resort after the cascade', async () => {
    await merge()
    const d = deps()
    await fillMarkets(
      { repoRoot: repo, seasonId: SEASON },
      { ...d, coversAreLastResort: () => true },
    )
    const markets = (d.covers.mock.calls as unknown as [MarketMergeResult[]][]).map(([rs]) =>
      rs.map((r) => r.market),
    )
    expect(markets).toEqual([[], ['de']])
    expect(d.covers.mock.invocationCallOrder[1]).toBeGreaterThan(
      d.art.mock.invocationCallOrder.at(-1) ?? Infinity,
    )
  })

  describe('with Canada’s list', () => {
    const coverUrl = 'https://recordstoredaycanada.ca/media/a.jpg'
    const mergeCanada = async (): Promise<void> => {
      for (const market of ['ca', 'de']) {
        const list = {
          market,
          sourceUrl: 'https://example.com/liste',
          fetchedAt: '2026-02-10T00:00:00.000Z',
          rows: [{ artist: `Band ${market}`, title: 'Lied', label: 'L', format: 'LP', coverUrl }],
          ids: {},
        }
        await writeMarkets(repo, SEASON, await buildMarkets(repo, SEASON, list))
      }
    }
    const asked = (d: ReturnType<typeof deps>): string[][] =>
      (d.covers.mock.calls as unknown as [MarketMergeResult[]][]).map(([rs]) =>
        rs.map((r) => r.market),
      )
    afterEach(() => vi.unstubAllEnvs())

    // The real adapter's flags, not a stand-in's.
    it('takes its covers last, and only while its switch is on', async () => {
      await mergeCanada()
      vi.stubEnv('WATCH_CANADA', 'on')
      const on = deps()
      await fillMarkets({ repoRoot: repo, seasonId: SEASON }, on)
      expect(asked(on)).toEqual([['de'], ['ca']])
      expect(on.covers.mock.invocationCallOrder[1]).toBeGreaterThan(
        on.art.mock.invocationCallOrder.at(-1) ?? Infinity,
      )
      vi.stubEnv('WATCH_CANADA', '')
      const off = deps()
      await fillMarkets({ repoRoot: repo, seasonId: SEASON }, off)
      expect(asked(off)).toEqual([['de']])
      expect(off.log).toHaveBeenCalledWith('ca: switched off, so no covers from its site')
    })
  })

  it('keeps earlier batches when Discogs fails, and still does the covers', async () => {
    await merge()
    const d = deps()
    d.discogs
      .mockImplementationOnce(async (rs) => rs.map((r) => ({ ...r, discogsMasterId: 777 })))
      .mockRejectedValueOnce(new Error('down'))
    d.art.mockRejectedValueOnce(new Error('also down'))
    await fillMarkets({ repoRoot: repo, seasonId: SEASON }, d)
    expect(await known()).toBe(20)
    expect(d.covers).toHaveBeenCalled()
    expect(d.log).toHaveBeenCalledWith('discogs lookup failed: down')
    expect(d.log).toHaveBeenCalledWith('art failed: also down')
  })

  it('applies discogs-overrides.json', async () => {
    await merge()
    await writeFile(
      dir('discogs-overrides.json'),
      JSON.stringify({ pin: { 'kapelle0-lied0': 5 }, reject: { 'kapelle1-lied1': [777] } }),
    )
    const d = deps()
    await fillMarkets({ repoRoot: repo, seasonId: SEASON }, d)
    const byId = new Map((await extras()).map((r) => [r.id, r.discogsMasterId]))
    expect([byId.get('kapelle0-lied0'), byId.get('kapelle1-lied1')]).toEqual([5, null])
    expect(d.discogs.mock.calls.flatMap(([rs]) => rs.map((r) => r.id))).not.toContain(
      'kapelle0-lied0',
    )
  })

  it('does nothing for a season without extra markets', async () => {
    const before = await snapshot(repo)
    const d = deps()
    await fillMarkets({ repoRoot: repo, seasonId: SEASON }, d)
    for (const f of [d.discogs, d.covers, d.art]) expect(f).not.toHaveBeenCalled()
    expect(await snapshot(repo)).toEqual(before)
  })
})

describe('fillMarketCovers', () => {
  const result = (ids: Record<string, string>): MarketMergeResult => ({
    market: 'de',
    rows: 1,
    matches: [],
    uncertain: [],
    nearMisses: [],
    skipped: [],
    staleOverrides: [],
    movedOverrides: [],
    extras: Object.entries(ids).map(([id, coverUrl]) => ({
      key: id,
      id,
      isNew: true,
      row: { artist: 'A', title: 'T', label: '', format: 'LP', ...(coverUrl ? { coverUrl } : {}) },
    })),
  })

  it('normalizes each cover into an empty slot, never replaces art, and survives a bad one', async () => {
    const png = await sharp({
      create: { width: 1200, height: 1200, channels: 3, background: '#a00' },
    })
      .png()
      .toBuffer()
    await mkdir(dir('art'), { recursive: true })
    await writeFile(dir('art', 'kept.jpg'), 'mine')
    const fetchImpl = vi.fn(async (input: unknown) =>
      String(input).includes('gone')
        ? new Response(null, { status: 404 })
        : new Response(String(input).includes('junk') ? 'nope' : new Uint8Array(png)),
    )
    const log = vi.fn()
    const filled = await fillMarketCovers(
      [
        result({
          kept: 'https://x.test/kept.png',
          fresh: 'https://x.test/fresh.png',
          gone: 'https://x.test/gone.png',
          junk: 'https://x.test/junk.png',
          none: '',
        }),
      ],
      {
        repoRoot: repo,
        seasonId: SEASON,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        log,
        delayMs: 0,
      },
    )
    expect(filled).toEqual(['fresh'])
    expect(await readFile(dir('art', 'kept.jpg'), 'utf8')).toBe('mine')
    expect((await sharp(dir('art', 'fresh.jpg')).metadata()).width).toBe(800)
    await expect(stat(dir('art', 'junk.jpg'))).rejects.toThrow()
    expect(log).toHaveBeenCalledWith('cover for gone failed: HTTP 404')
    expect(log).toHaveBeenLastCalledWith('market covers: 1 of 3 filled')
  })

  it('tries a failed cover three times in two weeks, not every day, and then no more', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 403 }))
    const days: number[] = []
    for (let day = 0; day < 40; day++) {
      const before = fetchImpl.mock.calls.length
      await fillMarketCovers([result({ a: 'https://x.test/a' })], {
        repoRoot: repo,
        seasonId: SEASON,
        fetchImpl,
        log: () => {},
        delayMs: 0,
        // The daily run is some hours early or late.
        now: () => new Date(Date.UTC(2027, 1, 1 + day, day % 2 ? 15 : 21)).toISOString(),
      })
      if (fetchImpl.mock.calls.length > before) days.push(day)
    }
    expect(days).toEqual([0, 3, 13])
    // A new address is a new cover.
    await fillMarketCovers([result({ a: 'https://x.test/b' })], {
      repoRoot: repo,
      seasonId: SEASON,
      fetchImpl,
      log: () => {},
    })
    expect(fetchImpl).toHaveBeenCalledTimes(4)
  })

  it('forgets a failure once the cover arrives', async () => {
    const png = await sharp({
      create: { width: 20, height: 20, channels: 3, background: '#0a0' },
    })
      .png()
      .toBuffer()
    const at = (day: number, res: () => Response) =>
      fillMarketCovers([result({ a: 'https://x.test/a' })], {
        repoRoot: repo,
        seasonId: SEASON,
        fetchImpl: async () => res(),
        log: () => {},
        now: () => `2027-02-0${day}T15:00:00.000Z`,
      })
    await at(1, () => new Response(null, { status: 500 }))
    expect((await loadCoverLog(repo, SEASON)).failed).toEqual({
      'https://x.test/a': {
        attempts: 1,
        last: '2027-02-01T15:00:00.000Z',
        error: 'HTTP 500 fetching https://x.test/a',
      },
    })
    expect(await at(4, () => new Response(new Uint8Array(png)))).toEqual(['a'])
    expect(await loadCoverLog(repo, SEASON)).toEqual({
      saved: {
        a: {
          market: 'de',
          url: 'https://x.test/a',
          sha256: sha256(await readFile(dir('art', 'a.jpg'))),
        },
      },
      failed: {},
    })
  })

  it('removes one market’s covers, and no other pictures', async () => {
    const png = await sharp({
      create: { width: 20, height: 20, channels: 3, background: '#0a0' },
    })
      .png()
      .toBuffer()
    const fetchImpl: typeof fetch = async () => new Response(new Uint8Array(png))
    const from = (market: string, ...ids: string[]): MarketMergeResult => ({
      ...result(Object.fromEntries(ids.map((id) => [id, `https://x.test/${id}`]))),
      market,
    })
    await fillMarketCovers([from('ca', 'one', 'two', 'gone'), from('de', 'three')], {
      repoRoot: repo,
      seasonId: SEASON,
      fetchImpl,
      log: () => {},
      delayMs: 0,
    })
    await writeFile(dir('art', 'searched.jpg'), 'from Discogs')
    await writeFile(dir('art', 'two.jpg'), 'chosen by hand since')
    await unlink(dir('art', 'gone.jpg'))
    const before = await snapshot(repo)

    const want = { removed: [`${SEASON}/art/one.jpg`], kept: [`${SEASON}/art/two.jpg`] }
    expect(await removeMarketCovers(repo, 'ca', { dryRun: true })).toEqual(want)
    expect(await snapshot(repo)).toEqual(before)
    expect(await removeMarketCovers(repo, 'ca')).toEqual(want)
    expect((await readdir(dir('art'))).sort()).toEqual(['searched.jpg', 'three.jpg', 'two.jpg'])
    expect(Object.keys((await loadCoverLog(repo, SEASON)).saved)).toEqual(['three'])
    expect(await removeMarketCovers(repo, 'ca')).toEqual({ removed: [], kept: [] })
  })

  it('stops when the time is up', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 404 }))
    let checks = 0
    await fillMarketCovers([result({ a: 'https://x.test/a', b: 'https://x.test/b' })], {
      repoRoot: repo,
      seasonId: SEASON,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      log: () => {},
      delayMs: 0,
      timeUp: () => checks++ > 0,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
