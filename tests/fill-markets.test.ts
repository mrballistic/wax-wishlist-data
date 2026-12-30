import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fillMarkets, type FillMarketsDeps } from '../scripts/fill-markets.js'
import { buildMarkets, writeMarkets } from '../scripts/markets/apply.js'
import { fillMarketCovers } from '../scripts/markets/covers.js'
import type { MarketMergeResult } from '../scripts/markets/merge.js'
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
