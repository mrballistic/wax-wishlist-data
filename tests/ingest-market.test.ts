import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ingestMarket,
  type IngestMarketDeps,
  MarketListMismatchError,
  MarketRevisionError,
} from '../scripts/ingest-market.js'
import type { MarketAdapter, ParsedMarketList } from '../scripts/markets/adapter.js'
import { fillMarketCovers } from '../scripts/markets/covers.js'
import { parseGermanList } from '../scripts/markets/de/parse.js'
import type { MarketMergeResult } from '../scripts/markets/merge.js'
import type { MarketRow, Release } from '../scripts/types.js'

import { DATA_ROOT, REPO_ROOT } from './helpers/releases.js'
import { copySeason, snapshot } from './helpers/season-repo.js'

const SEASON = '2026-april'
const URL_A = 'https://example.com/liste'
const NOW = '2026-12-29T12:00:00.000Z'

let repo: string
let releases: Release[]
const dir = (...p: string[]): string => join(repo, 'releases', SEASON, ...p)
const read = async (p: string) => JSON.parse(await readFile(p, 'utf8'))

beforeEach(async () => {
  repo = await copySeason(DATA_ROOT, SEASON)
  releases = await read(dir('releases.json'))
})

/** `both` rows from the season's own list, then `only` rows no one else has. */
const rows = (both: number, only: number): MarketRow[] => [
  ...releases
    .slice(0, both)
    .map(({ artist, title, label, format }) => ({ artist, title, label, format })),
  ...Array.from({ length: only }, (_, i) => ({
    artist: `Kapelle${i}`,
    title: `Lied${i}`,
    label: 'Lab',
    format: 'LP',
    coverUrl: `https://example.com/${i}.png`,
  })),
]

function deps(list: Partial<ParsedMarketList>, over: Partial<IngestMarketDeps> = {}) {
  const adapter: MarketAdapter = {
    code: 'de',
    minRows: 5,
    minMatchShare: 0.3,
    discover: async () => ({ missing: 'not used here' }),
    parse: vi.fn(async () => ({ rows: [], skipped: [], ...list })),
  }
  return {
    adapter: vi.fn(() => adapter),
    fetchList: vi.fn(async () => ({ body: Buffer.from('<html>'), etag: '"e1"' })),
    discogs: vi.fn(async (rs: Release[]) => rs.map((r) => ({ ...r, discogsMasterId: 777 }))),
    covers: vi.fn(async () => []),
    art: vi.fn(async () => {}),
    now: () => NOW,
    log: () => {},
    ...over,
  } satisfies IngestMarketDeps
}
const opts = (over = {}) => ({
  repoRoot: repo,
  seasonId: SEASON,
  market: 'de',
  listUrl: URL_A,
  ...over,
})

describe('ingestMarket', () => {
  it('stamps the core list, writes extras and the list, and enriches only the extras', async () => {
    const d = deps({ rows: rows(6, 2), skipped: [{ row: 'X', reason: 'no' }] })
    const { kind, result } = await ingestMarket(opts(), d)

    expect(kind).toBe('merged')
    expect(result).toMatchObject({ rows: 9, skipped: [{ row: 'X', reason: 'no' }] })
    const after: Release[] = await read(dir('releases.json'))
    expect(after.filter((r) => r.markets?.includes('de'))).toHaveLength(6)
    const extras: Release[] = await read(dir('extras.json'))
    expect(extras.map((r) => [r.id, r.discogsMasterId, r.markets])).toEqual([
      ['kapelle0-lied0', 777, ['de']],
      ['kapelle1-lied1', 777, ['de']],
    ])
    expect(vi.mocked(d.discogs).mock.calls[0]?.[0].map((r: Release) => r.id)).toEqual([
      'kapelle0-lied0',
      'kapelle1-lied1',
    ])
    expect(await read(dir('markets', 'de.json'))).toMatchObject({
      market: 'de',
      sourceUrl: URL_A,
      etag: '"e1"',
      fetchedAt: NOW,
      ids: { 'kapelle0-lied0-lp': 'kapelle0-lied0' },
    })
    // The list's covers come before the cascade, which sees the whole season.
    expect(vi.mocked(d.covers).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(d.art).mock.invocationCallOrder[0] ?? 0,
    )
    expect(d.art).toHaveBeenCalledWith(
      expect.objectContaining({
        releases: expect.objectContaining({ length: releases.length + 2 }),
      }),
    )
  })

  it('writes nothing on a dry run, and uses a list it is handed without fetching', async () => {
    const before = await snapshot(repo)
    const d = deps({ rows: rows(6, 2) })
    const { result } = await ingestMarket(opts({ dryRun: true, body: Buffer.from('x') }), d)
    expect(result?.extras).toHaveLength(2)
    expect(await snapshot(repo)).toEqual(before)
    for (const f of [d.fetchList, d.discogs, d.covers, d.art]) expect(f).not.toHaveBeenCalled()
  })

  it('re-merges the saved list without a URL, applying overrides and keeping Discogs ids', async () => {
    await ingestMarket(opts(), deps({ rows: rows(6, 2) }))
    await writeFile(
      dir('markets', 'de-overrides.json'),
      JSON.stringify({ skip: ['kapelle1-lied1-lp'] }),
    )
    const d = deps({})
    await ingestMarket(opts({ listUrl: undefined }), d)
    expect(d.fetchList).not.toHaveBeenCalled()
    expect(d.discogs).not.toHaveBeenCalled()
    const extras: Release[] = await read(dir('extras.json'))
    expect(extras.map((r) => [r.id, r.discogsMasterId])).toEqual([['kapelle0-lied0', 777]])
  })

  it('applies discogs-overrides.json to extras', async () => {
    await writeFile(
      dir('discogs-overrides.json'),
      JSON.stringify({ pin: { 'kapelle0-lied0': 5 }, reject: { 'kapelle1-lied1': [777] } }),
    )
    const d = deps({ rows: rows(6, 2) })
    await ingestMarket(opts(), d)
    expect(vi.mocked(d.discogs).mock.calls[0]?.[0].map((r: Release) => r.id)).toEqual([
      'kapelle1-lied1',
    ])
    const extras: Release[] = await read(dir('extras.json'))
    expect(extras.map((r) => r.discogsMasterId)).toEqual([5, null])
  })

  it('still publishes when Discogs or the art step fails', async () => {
    const fail = async (): Promise<never> => {
      throw new Error('down')
    }
    const log = vi.fn()
    await ingestMarket(opts(), deps({ rows: rows(6, 1) }, { discogs: fail, art: fail, log }))
    expect(await read(dir('extras.json'))).toHaveLength(1)
    expect(log).toHaveBeenCalledWith('discogs lookup failed: down')
    expect(log).toHaveBeenCalledWith('art failed: down')
  })

  it('stops when only the rows matter and they are the same', async () => {
    const list = { rows: rows(6, 2) }
    await ingestMarket(opts(), deps(list))
    const before = await snapshot(repo)
    const same = await ingestMarket(opts({ onlyIfChanged: true }), deps(list))
    expect(same).toEqual({ kind: 'unchanged', result: null })
    expect(await snapshot(repo)).toEqual(before)
    const more = await ingestMarket(opts({ onlyIfChanged: true }), deps({ rows: rows(6, 3) }))
    expect(more.kind).toBe('merged')
  })

  it.each([
    ['too few rows', () => rows(4, 0), /Parsed only 4 rows/],
    [
      'a list that barely overlaps',
      () => rows(2, 8),
      /Only 2 of 10 de rows match .*\(20%, need 30%\)/,
    ],
  ])('refuses %s, writing nothing', async (_, make, want) => {
    const before = await snapshot(repo)
    await expect(ingestMarket(opts(), deps({ rows: make() }))).rejects.toThrow(want)
    expect(await snapshot(repo)).toEqual(before)
  })

  describe('a revision that drops rows', () => {
    it('refuses the first page of a list it has in full, and keeps what is saved', async () => {
      // The reviewer's scenario, on the real list: 504 rows, then only the first 100.
      const html = await readFile(join(REPO_ROOT, 'tests/fixtures/markets/de-2026.html'), 'utf8')
      const full = parseGermanList(html)
      await ingestMarket(opts(), deps(full))
      expect(await read(dir('extras.json'))).toHaveLength(264)
      const before = await snapshot(repo)
      const cut = deps({ rows: full.rows.slice(0, 100) })
      for (const over of [{}, { onlyIfChanged: true }, { dryRun: true }]) {
        await expect(ingestMarket(opts(over), cut)).rejects.toThrow(MarketRevisionError)
      }
      expect(await snapshot(repo)).toEqual(before)
      // By hand, on purpose, it goes through.
      await ingestMarket(opts({ allowRemovals: true }), cut)
      expect(await read(dir('extras.json'))).toHaveLength(60)
    }, 60_000)

    it('allows up to 15%, and doesn’t count a row whose format was corrected', async () => {
      const all = rows(15, 5)
      await ingestMarket(opts(), deps({ rows: all }))
      const corrected = all.map((r) => ({ ...r, format: `${r.format} (red)` }))
      await ingestMarket(opts(), deps({ rows: corrected.slice(3) }))
      expect(await read(dir('extras.json'))).toHaveLength(5)
      await expect(ingestMarket(opts(), deps({ rows: corrected.slice(6) }))).rejects.toThrow(
        /drops 3 of the 17 saved de rows \(18%, limit 15%\)/,
      )
    })

    it('counts another event’s list as a dropped one once a list is saved', async () => {
      await ingestMarket(opts(), deps({ rows: rows(9, 1) }))
      await expect(ingestMarket(opts(), deps({ rows: rows(0, 9) }))).rejects.toThrow(
        MarketRevisionError,
      )
    })
  })

  it('throws MarketListMismatchError for another event’s list, so the watcher can wait', async () => {
    await expect(ingestMarket(opts(), deps({ rows: rows(0, 9) }))).rejects.toBeInstanceOf(
      MarketListMismatchError,
    )
  })

  it('needs the US list published, a URL the first time, and a page that exists', async () => {
    const d = deps({ rows: rows(6, 0) })
    await expect(ingestMarket(opts({ seasonId: '2027-april' }), d)).rejects.toThrow(
      /publish the US list/,
    )
    await expect(ingestMarket(opts({ listUrl: undefined }), d)).rejects.toThrow(
      /pass the list’s URL/,
    )
    await expect(ingestMarket(opts(), deps({}, { fetchList: async () => null }))).rejects.toThrow(
      /HTTP 404/,
    )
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
})
