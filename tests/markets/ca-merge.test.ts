import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { writeReleases } from '../../scripts/generate-json.js'
import {
  ingestMarket,
  type IngestMarketDeps,
  type IngestMarketOptions,
  type IngestMarketOutcome,
  savedFetch,
  savingFetch,
} from '../../scripts/ingest-market.js'
import { reapplyMarkets } from '../../scripts/markets/apply.js'
import { canada } from '../../scripts/markets/ca/index.js'
import { loadExtras, loadMarketList } from '../../scripts/markets/files.js'
import { formatMarketReport } from '../../scripts/markets/merge.js'
import { checkSeasonMarkets } from '../../scripts/markets/registry.js'
import { registerSeason } from '../../scripts/register-season.js'
import {
  MarketsRegistrySchema,
  type Release,
  ReleaseListSchema,
  type Season,
  SeasonSchema,
  SeasonsListSchema,
} from '../../scripts/types.js'
import {
  APRIL_PAGE,
  APRIL_PDF,
  APRIL_URL,
  FRIDAY_PAGE,
  FRIDAY_PDF,
  FRIDAY_URL,
} from '../helpers/canada.js'
import { DATA_ROOT, REPO_ROOT } from '../helpers/releases.js'
import { copySeason, snapshot } from '../helpers/season-repo.js'

const APRIL = '2026-april'
const FRIDAY = '2026-november'
const now = (): string => '2026-12-29T12:00:00.000Z'
const RELEASES = `releases/${FRIDAY}/releases.json`
const PDF_LINK = /<a class="btn[^]*?<\/a>/

let repo: string
const json = async (path: string) => JSON.parse(await readFile(join(repo, path), 'utf8'))
const releases = async (): Promise<Release[]> => ReleaseListSchema.parse(await json(RELEASES))
const season = async (): Promise<Season | undefined> =>
  SeasonsListSchema.parse(await json('seasons.json')).find((s) => s.id === FRIDAY)
const ingest = (
  page = FRIDAY_PAGE,
  over: Partial<IngestMarketOptions> = {},
): Promise<IngestMarketOutcome> =>
  ingestMarket(
    {
      repoRoot: repo,
      seasonId: FRIDAY,
      market: 'ca',
      listUrl: FRIDAY_URL,
      body: Buffer.from(page),
      ...over,
    },
    { fetchList: async () => ({ body: FRIDAY_PDF, etag: null }), now, log: () => {} },
  )

const FRANKIE = 'frankie-goes-to-hollywood-relax-the-complete-story'

/** The frozen US list, plus one UK exclusive that Canada's page has too. */
beforeEach(async () => {
  repo = await copySeason(DATA_ROOT, FRIDAY)
  await registerSeason(FRIDAY, '2026-11-27', undefined, repo, now)
  const us = (await releases()).map((r): Release => ({ ...r, regions: ['us'] }))
  const uk: Release = {
    ...(us[0] as Release),
    id: FRANKIE,
    artist: 'Frankie Goes To Hollywood',
    title: 'Relax: The Complete Story',
    regions: ['uk'],
  }
  await writeReleases(join(repo, RELEASES), [...us, uk])
})

describe('Canada’s Black Friday: the US list plus its own titles', () => {
  it('marks everything on the US list, adds the extras, and says what it’s based on', async () => {
    const { result } = await ingest()
    if (!result) throw new Error('no result')
    for (const r of await releases()) {
      const us = r.regions?.includes('us') ?? true
      // A UK exclusive only when Canada's own page has it.
      expect(r.markets?.includes('ca'), r.id).toBe(us || r.id === FRANKIE)
    }
    const extras = (await loadExtras(repo, FRIDAY)) ?? []
    expect(extras.map((r) => [r.id, r.label, r.format, r.description, r.markets])).toEqual([
      ['billy-talent-try-honesty', 'Dine Alone', '10" (Neon Green Vinyl)', '', ['ca']],
      ['garolou-garolou', 'Return To Analog', 'LP', '', ['ca']],
      ['offenbach-coup-de-foudre', 'Return To Analog', 'LP', '', ['ca']],
      ['offenbach-coup-de-foudre-ca', 'Return To Analog', 'LP Picture Disc', '', ['ca']],
    ])
    expect(await season()).toMatchObject({ basedOn: { ca: 'us' } })
    expect(await loadMarketList(repo, FRIDAY, 'ca')).toMatchObject({ basedOn: 'us' })
    expect(formatMarketReport(result, FRIDAY)).toMatch(
      /This list adds to the us list: all \d+ releases there are marked as sold in ca too/,
    )
  })

  // The live files too: the promise to shipped apps is about them.
  it.each([
    ['frozen', DATA_ROOT],
    ['live', REPO_ROOT],
  ])(
    'changes no byte a shipped app reads in the %s files, and leaves no trace',
    async (_, root) => {
      repo = await copySeason(root, FRIDAY)
      if (!(await season())) await registerSeason(FRIDAY, '2026-11-27', undefined, repo, now)
      await rm(join(repo, 'releases', FRIDAY, 'markets'), { recursive: true, force: true })
      await reapplyMarkets(repo, FRIDAY, now)
      const before = await snapshot(repo)
      await ingest()
      const without = async (path: string, ...drop: string[]): Promise<string> => {
        const list: Record<string, unknown>[] = await json(path)
        const kept = list.map((o) =>
          Object.fromEntries(Object.entries(o).filter(([k]) => !drop.includes(k))),
        )
        return `${JSON.stringify(kept, null, 2)}\n`
      }
      expect(await without(RELEASES, 'markets')).toBe(before[RELEASES])
      expect(await without('seasons.json', 'markets', 'extrasUrl', 'basedOn')).toBe(
        before['seasons.json'],
      )

      await rm(join(repo, 'releases', FRIDAY, 'markets'), { recursive: true })
      await reapplyMarkets(repo, FRIDAY, now)
      const unstamped = (files: Record<string, string>): Record<string, string | undefined> => ({
        ...files,
        'current.json': files['current.json']?.replace(/\n {2}"contentUpdatedAt": "[^"]*"/, ''),
      })
      expect(unstamped(await snapshot(repo))).toEqual(unstamped(before))
    },
  )

  it('survives a re-merge and a re-registered season', async () => {
    await ingest()
    const after = await snapshot(repo)
    await reapplyMarkets(repo, FRIDAY, now)
    expect(await snapshot(repo)).toEqual(after)
    expect((await ingest(FRIDAY_PAGE, { onlyIfChanged: true })).kind).toBe('unchanged')
    await registerSeason(FRIDAY, '2026-11-27', undefined, repo, now)
    expect(await season()).toMatchObject({ basedOn: { ca: 'us' } })
  })

  it('is checked: every US release must be in it, and the season must say so', async () => {
    await ingest()
    const registry = MarketsRegistrySchema.parse(
      JSON.parse(await readFile(join(REPO_ROOT, 'markets.json'), 'utf8')),
    )
    const files = {
      // As it is once the UK list is merged, which this repo has no file for.
      season: { ...(await season()), markets: ['us', 'uk', 'ca'] } as Season,
      releases: await releases(),
      extras: await loadExtras(repo, FRIDAY),
      hasUk: true,
      lists: [{ market: 'ca', basedOn: 'us' as const }],
    }
    expect(checkSeasonMarkets(files, registry)).toEqual([])
    expect(checkSeasonMarkets({ ...files, lists: [{ market: 'ca' }] }, registry)).toEqual([
      'basedOn is {ca: us}, expected {}',
    ])
    const short = files.releases.map((r) =>
      r.id === 'the-beatles-rubber-soul' ? { ...r, markets: ['us'] } : r,
    )
    expect(checkSeasonMarkets({ ...files, releases: short }, registry)).toEqual([
      expect.stringMatching(/the-beatles-rubber-soul is in us but not in ca/),
    ])
    const bare = { ...files.season, markets: undefined, extrasUrl: undefined }
    expect(SeasonSchema.safeParse(bare).success).toBe(false)
    expect(SeasonSchema.safeParse({ ...files.season, basedOn: {} }).success).toBe(false)
    expect(SeasonSchema.safeParse({ ...files.season, basedOn: { ca: 'de' } }).success).toBe(false)
  })

  it('stops when the page turns into a full list, is nearly empty, or loses titles', async () => {
    const cards = [...FRIDAY_PAGE.matchAll(/<li class="[^]*?<\/li>/g)].map(([c]) => c)
    const page = (list: string[]): string =>
      FRIDAY_PAGE.replace(
        /<ul class="release-grid">[^]*<\/ul>/,
        () => `<ul>${list.join('\n')}</ul>`,
      ).replace('Showing 7', `Showing ${list.length}`)
    const full = Array.from({ length: 61 }, (_, i) =>
      String(cards[1]).replaceAll('Garolou<', `Garolou ${i}<`),
    )
    const before = await snapshot(repo)
    await expect(ingest(page(full).replace(PDF_LINK, ''))).rejects.toThrow(
      /61 rows .*looks like a full list/,
    )
    await expect(ingest(page(cards.slice(0, 2)))).rejects.toThrow(/Parsed only 2 rows/)
    expect(await snapshot(repo)).toEqual(before)

    await ingest()
    const merged = await snapshot(repo)
    await expect(ingest(page(cards.slice(0, 5)))).rejects.toThrow(/drops 2 of the 7 saved ca rows/)
    expect(await snapshot(repo)).toEqual(merged)
  })
})

describe('Canada’s April list', () => {
  it('is complete in itself: only its own rows are marked', async () => {
    const opts = {
      repoRoot: await copySeason(DATA_ROOT, APRIL),
      seasonId: APRIL,
      market: 'ca',
      listUrl: APRIL_URL,
      body: Buffer.from(APRIL_PAGE),
      dryRun: true,
    }
    const deps: Partial<IngestMarketDeps> = {
      fetchList: async () => ({ body: APRIL_PDF, etag: null }),
      log: () => {},
    }
    const adapter = () => ({ ...canada, minRows: 5 })
    const { result } = await ingestMarket(opts, { ...deps, adapter })
    expect(result?.basedOn).toBeUndefined()
    expect(result?.matches.map((m) => [m.row.format, m.releaseId])).toEqual(
      expect.arrayContaining([
        ['2xLP', 'jeff-buckley-live-a-lolympia'],
        ['CD', 'jeff-buckley-live-a-lolympia-2'],
      ]),
    )
    expect(result?.extras.map((e) => e.id)).toEqual([
      'arcade-fire-open-your-heart-or-die-trying',
      'deja-voodoo-cemetery',
      'france-gall-ella-elle-la-remix',
      'judas-priest-live-in-la',
    ])
    // Of ten records three must be on the US list, or it's another event's.
    const share = async (matched: number): Promise<unknown> => {
      const cards = [...APRIL_PAGE.matchAll(/<li class="[^]*?<\/li>/g)].map(([li]) => li)
      const mine = cards
        .filter((li) => /Jeff Buckley<|The Rolling Stones</.test(li))
        .slice(0, matched)
      const own = Array.from({ length: 10 - matched }, (_, i) =>
        String(cards.find((li) => li.includes('Deja Voodoo')))
          .replace('Deja Voodoo', `Kapelle${i}`)
          .replace('Cemetery<', `Lied${i}<`),
      )
      expect(mine).toHaveLength(matched)
      const page = APRIL_PAGE.replace(
        /<ul class="release-grid">[^]*<\/ul>/,
        () => `<ul>${[...mine, ...own].join('')}</ul>`,
      )
        .replace('Showing 12', 'Showing 10')
        .replace(PDF_LINK, '')
      return ingestMarket({ ...opts, body: Buffer.from(page) }, { ...deps, adapter })
    }
    await expect(share(3)).resolves.toMatchObject({ kind: 'merged' })
    await expect(share(2)).rejects.toThrow(/20%, need 30%/)
    // The trimmed page is far below the real floor.
    await expect(ingestMarket(opts, deps)).rejects.toThrow(/Parsed only 12 rows .*at least 100/)
  })
})

it('keeps a copy of what it fetches, which a later run reads instead of the site', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const dir = join(repo, 'kept')
  const site = vi.fn(async (url: string) =>
    url.endsWith('gone') ? null : { body: Buffer.from(url), etag: '"e"' },
  )
  const save = savingFetch(dir, site)
  await save(FRIDAY_URL)
  await save(`${FRIDAY_URL}/list.pdf`)
  await save(`${FRIDAY_URL}/gone`)
  log.mockRestore()
  expect(Object.keys(await snapshot(dir)).sort()).toEqual([
    'black-friday-2026-list.pdf',
    'black-friday-2026.html',
  ])
  const read = savedFetch(dir)
  expect((await read(`${FRIDAY_URL}/list.pdf`))?.body.toString()).toBe(`${FRIDAY_URL}/list.pdf`)
  expect(await read(`${FRIDAY_URL}/gone`)).toBeNull()
  expect(site).toHaveBeenCalledTimes(3)
})
