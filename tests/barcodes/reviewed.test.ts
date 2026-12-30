import { cp, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  applyReviewedBarcodes,
  checkReviewedBarcodes,
  clearReviewedBarcodes,
  loadReviewedBarcodes,
  type ReviewedBarcodes,
  ReviewedBarcodesSchema,
} from '../../scripts/barcodes/reviewed.js'
import { ingestUk } from '../../scripts/ingest-uk.js'
import { refreshSeason } from '../../scripts/refresh-season.js'
import type { SiteIndex } from '../../scripts/rsd/site-index.js'
import { type Release, toRawRelease } from '../../scripts/types.js'
import { publishSeason } from '../../scripts/watch/publish.js'
import { REPO_ROOT } from '../helpers/releases.js'
import { copySeason, snapshot } from '../helpers/season-repo.js'

const CODE = '036000291452'
const OTHER = '4006381333931'
const entry = (upc = CODE) => ({
  upc,
  discogsRelease: 10,
  approvedBy: 'Todd Greco',
  approvedOn: '2026-12-30',
})
const file = (over: Partial<ReviewedBarcodes> = {}): ReviewedBarcodes => ({
  barcodes: { a: entry() },
  withdrawn: {},
  ...over,
})

describe('applying and clearing', () => {
  const r = (id: string, upc?: string | null) => (upc === undefined ? { id } : { id, upc })

  it('fills only what is empty', () => {
    const other = r('b', null)
    expect(applyReviewedBarcodes([r('a'), r('a', null), r('a', OTHER), other], file())).toEqual([
      r('a', CODE),
      r('a', CODE),
      r('a', OTHER),
      other,
    ])
    expect(applyReviewedBarcodes([other], file())[0]).toBe(other)
  })

  it('clears its own and withdrawn ones, and no official one', () => {
    const f = file({ withdrawn: { a: [OTHER], b: [CODE] } })
    expect(clearReviewedBarcodes([r('a', CODE), r('a', OTHER), r('b', CODE)], f)).toEqual([
      r('a', null),
      r('a', null),
      r('b', null),
    ])
    const official = [r('a', '012345678905'), r('b', OTHER), r('c', CODE), r('a')]
    expect(clearReviewedBarcodes(official, f)).toEqual(official)
  })
})

describe('the file', () => {
  it.each([
    ['nobody’s name', { barcodes: { a: { ...entry(), approvedBy: ' ' } } }],
    ['no date', { barcodes: { a: { ...entry(), approvedOn: '' } } }],
    ['a wrong check digit', { barcodes: { a: entry('036000291453') } }],
    ['spaces in the code', { barcodes: { a: entry('0 36000 29145 2') } }],
    ['the longer spelling of a UPC', { barcodes: { a: entry('0036000291452') } }],
    ['one barcode twice', { barcodes: { a: entry(), b: entry() } }],
    ['one both approved and withdrawn', { barcodes: { a: entry() }, withdrawn: { a: [CODE] } }],
  ])('is refused with %s', (_, content) => {
    expect(ReviewedBarcodesSchema.safeParse(content).success).toBe(false)
  })

  it('is checked against everything published', () => {
    const at = (seasonId: string, id: string, upc: string) => ({ seasonId, id, upc })
    const check = (published: ReturnType<typeof at>[], ids = ['a']) =>
      checkReviewedBarcodes(
        file(),
        ids.map((id) => ({ id })),
        published,
        's',
      )
    expect(check([at('s', 'a', CODE), at('s', 'b', OTHER)])).toEqual([])
    expect(check([], ['b'])).toEqual(['a isn’t in releases.json'])
    expect(check([at('s', 'b', CODE)])[0]).toMatch(/already the barcode of b/)
    // The same id in another season is another release.
    expect(check([at('t', 'a', '0036000291452')])[0]).toMatch(/already the barcode of a \(t\)/)
  })
})

/** Everything that writes a season, with nothing new to say about it. */
const seasons = (await readdir(join(REPO_ROOT, 'releases'))).sort()
const none = async (): Promise<null> => null
const noSite = () => ({ slugs: async () => [], page: none, image: async () => Buffer.alloc(0) })
const refresh = (repo: string, seasonId: string, index: SiteIndex | null = null) =>
  refreshSeason(
    { repoRoot: repo, seasonId, now: () => '2026-12-30T00:00:00.000Z' },
    { siteIndex: async () => index, discogs: async (r) => r, art: async () => {}, ukSite: noSite },
  )
const publish = async (repo: string, seasonId: string): Promise<void> => {
  const all: Release[] = JSON.parse(
    await readFile(join(repo, 'releases', seasonId, 'releases.json'), 'utf8'),
  )
  await publishSeason(
    {
      repoRoot: repo,
      seasonId,
      date: '2026-11-27',
      releases: all.filter((r) => r.regions?.includes('us') ?? true).map(toRawRelease),
    },
    {
      siteIndex: none,
      enrich: async (rs) =>
        rs.map((r) => ({
          ...r,
          discogsMasterId: r.discogsMasterId ?? null,
          artFilename: `${r.id}.jpg`,
        })),
      fetchArt: async () => {},
      register: async () => {},
    },
  )
}
const put = (repo: string, seasonId: string, content: unknown): Promise<void> =>
  writeFile(join(repo, 'releases', seasonId, 'reviewed-barcodes.json'), JSON.stringify(content))
const releasesOf = async (repo: string, seasonId: string): Promise<Release[]> =>
  JSON.parse(await readFile(join(repo, 'releases', seasonId, 'releases.json'), 'utf8'))

// The live files: the promise is about them.
describe.each(seasons)('live %s', (seasonId) => {
  it('keeps every byte until a barcode is approved, and then gains that one line', async () => {
    const repo = await copySeason(REPO_ROOT, seasonId)
    await cp(join(REPO_ROOT, 'markets.json'), join(repo, 'markets.json'))
    const before = await snapshot(repo)
    const same = async (): Promise<void> => {
      await refresh(repo, seasonId)
      expect(await snapshot(repo)).toEqual(before)
      await publish(repo, seasonId)
      expect(await snapshot(repo)).toEqual(before)
    }
    // Unless the season has approved ones already, with no file and with an empty one.
    if (Object.keys((await loadReviewedBarcodes(repo, seasonId)).barcodes).length > 0) return
    await same()
    await put(repo, seasonId, { barcodes: {} })
    before[`releases/${seasonId}/reviewed-barcodes.json`] = '{"barcodes":{}}'
    await same()

    const old = await releasesOf(repo, seasonId)
    const target = old.find((r) => !r.upc)
    if (!target) return
    await put(repo, seasonId, { barcodes: { [target.id]: entry() } })
    await refresh(repo, seasonId)
    expect(await releasesOf(repo, seasonId)).toEqual(
      old.map((r) => (r.id === target.id ? { ...r, upc: CODE } : r)),
    )
    // Applying it again is no news: phones aren't told to download again.
    const after = await snapshot(repo)
    expect(await refresh(repo, seasonId)).toEqual({ dataChanged: false, stamped: false })
    await publish(repo, seasonId)
    expect(await snapshot(repo)).toEqual(after)

    // Withdrawn, it is gone.
    await put(repo, seasonId, { withdrawn: { [target.id]: [CODE] } })
    await refresh(repo, seasonId)
    expect((await releasesOf(repo, seasonId)).find((r) => r.id === target.id)?.upc).toBeNull()
  })
})

describe('an official barcode', () => {
  const seasonId = '2026-november'
  const id = 'soul-jazz-records-presents-studio-one-djs-2'

  it('replaces a reviewed one as soon as the page has it', async () => {
    const repo = await copySeason(REPO_ROOT, seasonId)
    const old = await releasesOf(repo, seasonId)
    const target = old.find((r) => r.id === id) as Release
    await writeFile(
      join(repo, 'releases', seasonId, 'releases.json'),
      JSON.stringify(old.map((r) => (r.id === id ? { ...r, upc: null } : r))),
    )
    await put(repo, seasonId, { barcodes: { [id]: entry() } })
    const upc = async (): Promise<string | null | undefined> =>
      (await releasesOf(repo, seasonId)).find((r) => r.id === id)?.upc
    await refresh(repo, seasonId)
    expect(await upc()).toBe(CODE)
    const page = {
      releaseId: '1',
      artist: target.artist,
      title: target.title,
      photoId: 1,
      format: target.format,
      label: target.label,
      description: '',
      tracklist: [],
      quantity: null,
      upc: OTHER,
      pageUrl: 'https://recordstoreday.com/SpecialRelease/1',
    }
    await refresh(repo, seasonId, { seasonId, eventId: 1, entries: [page] })
    expect(await upc()).toBe(OTHER)
    // And stays, when the page can't be read.
    await refresh(repo, seasonId)
    await publish(repo, seasonId)
    expect(await upc()).toBe(OTHER)
  })

  it('a UK-only release keeps its reviewed one through every way of publishing', async () => {
    const repo = await copySeason(REPO_ROOT, seasonId)
    const uk = 'knats-a-great-day-in-newcastle-live'
    const upc = async (): Promise<string | null | undefined> =>
      (await releasesOf(repo, seasonId)).find((r) => r.id === uk)?.upc
    const again = () =>
      ingestUk(
        { repoRoot: repo, seasonId },
        { discogs: async (r) => r, art: async () => {}, ukSite: noSite, log: () => {} },
      )
    if (await upc()) return
    await put(repo, seasonId, { barcodes: { [uk]: entry() } })
    for (const step of [
      again,
      () => refresh(repo, seasonId),
      () => publish(repo, seasonId),
      again,
    ]) {
      await step()
      expect(await upc()).toBe(CODE)
    }
    await put(repo, seasonId, { withdrawn: { [uk]: [CODE] } })
    await again()
    expect(await upc()).toBeNull()
  })
})
