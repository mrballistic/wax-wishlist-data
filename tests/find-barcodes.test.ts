import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DiscogsAuthError,
  type DiscogsClient,
  type DiscogsRelease,
  type SearchPage,
} from '../scripts/barcodes/client.js'
import { ReviewedBarcodesSchema } from '../scripts/barcodes/reviewed.js'
import { draftFor, findBarcodes, formatReport } from '../scripts/find-barcodes.js'
import type { Release } from '../scripts/types.js'

import { makeRelease } from './helpers/releases.js'
import { snapshot } from './helpers/season-repo.js'

const CODE = '036000291452'
const SEASON = '2026-november'
let repo: string
const season = async (id: string, releases: Release[]): Promise<void> => {
  await mkdir(join(repo, 'releases', id), { recursive: true })
  await writeFile(join(repo, 'releases', id, 'releases.json'), JSON.stringify(releases))
}
const missing = (over: Partial<Release> = {}): Release => ({
  ...makeRelease(1),
  id: 'prince-3121',
  artist: 'Prince',
  title: '3121 Las Vegas Live',
  label: 'Legacy',
  format: '3xLP',
  discogsMasterId: null,
  artFilename: null,
  ...over,
})
const found = (over: Partial<DiscogsRelease> = {}): DiscogsRelease => ({
  id: 10,
  title: '3121 Las Vegas Live',
  artists: [{ name: 'Prince' }],
  year: 2026,
  country: 'US',
  formats: [{ name: 'Vinyl', qty: '3', descriptions: ['LP', 'Record Store Day'] }],
  labels: [{ id: 4, name: 'NPG Records', catno: 'N1' }],
  identifiers: [{ type: 'Barcode', value: CODE }],
  ...over,
})
/** A made-up Discogs. Legacy is NPG's parent's parent. */
const discogs = (releases: DiscogsRelease[]) => {
  const page = (list: DiscogsRelease[]): SearchPage => ({
    results: list.map((r) => ({ id: r.id, title: `${r.artists?.[0]?.name} - ${r.title}` })),
    total: list.length,
  })
  return {
    search: vi.fn<DiscogsClient['search']>(async () => page(releases)),
    release: vi.fn<DiscogsClient['release']>(
      async (id) => releases.find((r) => r.id === id) as DiscogsRelease,
    ),
    label: vi.fn<DiscogsClient['label']>(async (id) => {
      const parents: Record<number, { id: number; name: string }> = {
        4: { id: 5, name: 'NPG Group' },
        5: { id: 6, name: 'Legacy' },
      }
      const parent = parents[id]
      return parent ? { name: 'x', parent_label: parent } : { name: 'x' }
    }),
  } satisfies DiscogsClient
}
const run = (client: DiscogsClient) => findBarcodes({ repoRoot: repo }, client, () => {})

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'wwd-find-'))
})

describe('findBarcodes', () => {
  it('looks only for what is missing, reads parents, and changes no file', async () => {
    await season(SEASON, [missing(), missing({ ...makeRelease(2), upc: '4006381333931' })])
    const before = await snapshot(repo)
    const client = discogs([found()])
    const [finding, ...rest] = await run(client)
    expect(rest).toEqual([])
    expect(finding).toMatchObject({
      id: 'prince-3121',
      seasonId: SEASON,
      lists: ['us'],
      incomplete: null,
    })
    expect(finding?.candidates.map((c) => [c.barcode, c.accepted])).toEqual([[CODE, true]])
    expect(client.search.mock.calls.map(([p]) => p)).toEqual([
      { artist: 'Prince', release_title: '3121 Las Vegas Live', year: '2026' },
      { q: 'Prince 3121 Las Vegas Live', year: '2026' },
      { barcode: CODE },
    ])
    expect(await snapshot(repo)).toEqual(before)
  })

  it('accepts nothing it hasn’t seen all of', async () => {
    await season(SEASON, [missing()])
    const accepted = async (client: DiscogsClient) =>
      (await run(client)).flatMap((f) => f.candidates).some((c) => c.accepted)
    const more = discogs([found()])
    more.search.mockResolvedValue({
      results: [{ id: 10, title: 'Prince - 3121 Las Vegas Live' }],
      total: 140,
    })
    expect(await accepted(more)).toBe(false)
    const many = Array.from({ length: 25 }, (_, i) => found({ id: 10 + i }))
    expect(await accepted(discogs(many))).toBe(false)
    const failing = discogs([found(), found({ id: 11 })])
    failing.release.mockResolvedValueOnce(found()).mockRejectedValueOnce(new Error('HTTP 500'))
    expect(await accepted(failing)).toBe(false)
    const unlabelled = discogs([found()])
    unlabelled.label.mockRejectedValue(new Error('HTTP 500'))
    expect(await accepted(unlabelled)).toBe(false)
  })

  it('refuses a barcode Discogs has on another title, or when that can’t be checked', async () => {
    await season(SEASON, [missing()])
    const other = { results: [{ id: 99, title: 'Somebody - Else' }], total: 1 }
    for (const last of [
      () => Promise.resolve(other),
      () => Promise.reject(new Error('HTTP 500')),
    ]) {
      const client = discogs([found()])
      const search = client.search.getMockImplementation() as DiscogsClient['search']
      client.search.mockImplementation(async (p) => ('barcode' in p ? last() : search(p)))
      const [finding] = await run(client)
      expect(finding?.candidates[0]?.accepted).toBe(false)
      expect(finding?.candidates[0]?.checks.at(-1)).toMatchObject({ name: 'barcode used once' })
    }
  })

  it('refuses one barcode for two of our releases, in any season', async () => {
    await season(SEASON, [missing()])
    await season('2026-april', [missing({ id: 'prince-april' })])
    const both = await run(discogs([found()]))
    expect(both.flatMap((f) => f.candidates.map((c) => c.accepted))).toEqual([false, false])
    await season('2026-april', [missing({ ...makeRelease(3), upc: '0036000291452' })])
    expect((await run(discogs([found()])))[0]?.candidates[0]?.accepted).toBe(false)
  })

  it('stops at once when the key is refused', async () => {
    await season(SEASON, [missing(), missing({ id: 'b', title: 'Other' })])
    const client = discogs([])
    client.search.mockRejectedValue(new DiscogsAuthError('refused'))
    await expect(run(client)).rejects.toThrow('refused')
    expect(client.search).toHaveBeenCalledTimes(1)
  })
})

describe('the report', () => {
  it('gives each candidate with reasons for and against, and escapes what Discogs says', async () => {
    await season(SEASON, [missing(), missing({ id: 'b', title: 'Lost', artist: 'Nobody' })])
    const vague = found({ id: 11, title: '3121 Las Vegas Live | <b>[x](y)', country: 'Japan' })
    const report = formatReport(await run(discogs([found(), vague])))
    expect(report).toContain(
      '2 releases without a barcode: 1 with one that fits in every way, 0 with suggestions only, 1 with nothing.',
    )
    expect(report).toContain(`- **Accepted: ${CODE}** https://www.discogs.com/release/10`)
    expect(report).toMatch(/Suggested only: .*release\/11/)
    expect(report).toMatch(/for: artist \(both are Prince\)/)
    expect(report).toMatch(/against: .*country \(US list \/ Japan\)/)
    expect(report).toContain('\\| \\<b\\>\\[x\\](y)')
    expect(report).toContain('## Nothing found')
  })

  it('drafts a reviewed file that is no good until somebody signs it', async () => {
    await season(SEASON, [missing()])
    const draft = draftFor(await run(discogs([found()])), SEASON) as {
      barcodes: Record<string, { approvedBy: string; approvedOn: string }>
    }
    expect(ReviewedBarcodesSchema.safeParse(draft).success).toBe(false)
    const entry = draft.barcodes['prince-3121']
    if (!entry) throw new Error('no draft')
    Object.assign(entry, { approvedBy: 'Todd Greco', approvedOn: '2026-12-30' })
    expect(ReviewedBarcodesSchema.parse(draft).barcodes['prince-3121']).toMatchObject({
      upc: CODE,
      discogsRelease: 10,
    })
  })
})
