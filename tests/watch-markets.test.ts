import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { MarketListMismatchError, MarketRevisionError } from '../scripts/ingest-market.js'
import type { MarketAdapter, MarketListLink } from '../scripts/markets/adapter.js'
import type { MarketMergeResult } from '../scripts/markets/merge.js'
import {
  marketIssueTitle,
  runWatchMarkets,
  type WatchMarketsDeps,
} from '../scripts/watch-markets.js'

import { DATA_ROOT } from './helpers/releases.js'
import { copySeason, snapshot } from './helpers/season-repo.js'

const SEASON = '2026-april'
const LINK: MarketListLink = { url: 'https://example.com/liste', etag: '"e1"' }
const RESULT = { market: 'de', matches: [], extras: [] } as unknown as MarketMergeResult

let repo: string
beforeEach(async () => {
  repo = await copySeason(DATA_ROOT, SEASON)
  await writeCurrent(SEASON)
})
const writeCurrent = (id: string): Promise<void> =>
  writeFile(
    join(repo, 'current.json'),
    JSON.stringify({
      id,
      label: 'April Drop 2026',
      date: '2026-04-18',
      status: 'upcoming',
      releasesUrl: 'https://example.com/r.json',
      artBaseUrl: 'https://example.com/art/',
    }),
  )
const adapter = (code: string, discover: MarketAdapter['discover']): MarketAdapter => ({
  code,
  minRows: 1,
  minMatchShare: 0.3,
  discover,
  parse: async () => ({ rows: [], skipped: [] }),
})
function deps(over: Partial<WatchMarketsDeps> = {}) {
  return {
    today: () => '2026-02-10',
    adapters: [adapter('de', async () => LINK)],
    ingest: vi.fn(async () => ({ kind: 'merged' as const, result: RESULT })),
    issues: {
      ensure: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      closeByPrefix: vi.fn(async () => {}),
    },
    log: vi.fn(),
    ...over,
  } satisfies WatchMarketsDeps
}
const save = async (etag?: string): Promise<void> => {
  const dir = join(repo, 'releases', SEASON, 'markets')
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'de.json'),
    JSON.stringify({
      market: 'de',
      sourceUrl: LINK.url,
      ...(etag ? { etag } : {}),
      fetchedAt: '2026-02-09T00:00:00.000Z',
      rows: [{ artist: 'A', title: 'T', label: '', format: 'LP' }],
    }),
  )
}
const kinds = (o: Awaited<ReturnType<typeof runWatchMarkets>>): string[] =>
  o.kind === 'checked' ? o.markets.map((m) => m.kind) : [o.kind]

describe('runWatchMarkets', () => {
  it('merges a new list, hands over what discover downloaded, and closes the issue', async () => {
    const body = Buffer.from('<table>')
    const d = deps({ adapters: [adapter('de', async () => ({ ...LINK, body }))] })
    expect(kinds(await runWatchMarkets({ repoRoot: repo }, d))).toEqual(['merged'])
    expect(d.ingest).toHaveBeenCalledWith(
      expect.objectContaining({
        seasonId: SEASON,
        market: 'de',
        listUrl: LINK.url,
        body,
        onlyIfChanged: true,
      }),
    )
    expect(d.issues.close).toHaveBeenCalledWith(
      `watch-markets: could not merge the de list for ${SEASON}`,
      expect.any(String),
    )
  })

  it('skips the merge when URL and ETag are the saved ones', async () => {
    await save('"e1"')
    const d = deps()
    expect(kinds(await runWatchMarkets({ repoRoot: repo }, d))).toEqual(['unchanged'])
    expect(d.ingest).not.toHaveBeenCalled()
    expect(d.issues.close).toHaveBeenCalled()
  })

  it('lets the rows decide when the ETag changed or there is none', async () => {
    await save('"old"')
    const ingest = vi.fn(async () => ({ kind: 'unchanged' as const, result: null }))
    expect(kinds(await runWatchMarkets({ repoRoot: repo }, deps({ ingest })))).toEqual([
      'unchanged',
    ])
    await save()
    const noEtag = [adapter('de', async () => ({ url: LINK.url }))]
    await runWatchMarkets({ repoRoot: repo }, deps({ ingest, adapters: noEtag }))
    expect(ingest).toHaveBeenCalledTimes(2)
  })

  it('waits quietly: no season, no US list, no market list, another event’s list', async () => {
    const run = async (over: Partial<WatchMarketsDeps>): Promise<string[]> => {
      const d = deps(over)
      const out = kinds(await runWatchMarkets({ repoRoot: repo }, d))
      expect(d.issues.ensure).not.toHaveBeenCalled()
      return out
    }
    expect(await run({ today: () => '2026-04-19' })).toEqual(['no-season'])
    expect(await run({ adapters: [adapter('de', async () => ({ missing: 'no table' }))] })).toEqual(
      ['not-listed'],
    )
    const mismatch = async (): Promise<never> => {
      throw new MarketListMismatchError('7%')
    }
    expect(await run({ ingest: mismatch })).toEqual(['other-event'])
    await writeCurrent('2027-april')
    expect(await run({})).toEqual(['no-us-list'])
  })

  describe('when the page stops showing a list', () => {
    const gone = { adapters: [adapter('de', async () => ({ missing: 'no table on the page' }))] }
    const mismatch = {
      ingest: vi.fn(async (): Promise<never> => {
        throw new MarketListMismatchError('Only 7% match')
      }),
    }
    const run = async (over: Partial<WatchMarketsDeps>) => {
      const d = deps(over)
      const out = kinds(await runWatchMarkets({ repoRoot: repo }, d))
      return { out, d }
    }

    it('opens the issue once a list has been merged, and changes nothing', async () => {
      await save()
      const before = await snapshot(repo)
      const { out, d } = await run(gone)
      expect(out).toEqual(['failed'])
      expect(d.issues.ensure).toHaveBeenCalledWith(
        marketIssueTitle('de', SEASON),
        expect.stringMatching(/no table on the page.*already merged/),
      )
      expect(d.ingest).not.toHaveBeenCalled()
      expect(await snapshot(repo)).toEqual(before)
    })

    // The season's date is 2026-04-18.
    it.each([
      ['2026-03-18', gone, ['not-listed']],
      ['2026-03-19', gone, ['failed']],
      ['2026-04-18', gone, ['failed']],
      ['2026-03-18', mismatch, ['other-event']],
      ['2026-03-19', mismatch, ['failed']],
    ])('on %s, 30 days before the event or later, opens it anyway', async (today, over, want) => {
      const { out, d } = await run({ ...over, today: () => today })
      expect(out).toEqual(want)
      expect(d.issues.ensure).toHaveBeenCalledTimes(want[0] === 'failed' ? 1 : 0)
    })

    it('says nothing about a list that is only ever merged by hand', async () => {
      await save()
      const manual = {
        adapters: [
          adapter('de', async () => ({ missing: 'dated address', manual: true as const })),
        ],
        today: () => '2026-04-10',
      }
      const { out, d } = await run(manual)
      expect(out).toEqual(['not-listed'])
      expect(d.issues.ensure).not.toHaveBeenCalled()
    })
  })

  it('keeps every line of what a page says inside the code block', async () => {
    const ingest = async (): Promise<never> => {
      throw new Error('unexpected columns: A\n\n@someone\nhttps://evil.test')
    }
    let body = ''
    const issues = {
      ...deps().issues,
      ensure: async (_: string, text: string) => void (body = text),
    }
    await runWatchMarkets({ repoRoot: repo }, deps({ ingest, issues }))
    expect(body).toContain(
      '\n    unexpected columns: A\n    \n    @someone\n    https://evil.test\n',
    )
  })

  it('opens one issue for a failing market and still checks the others', async () => {
    const d = deps({
      adapters: [
        adapter('ca', async () => {
          throw new Error('HTTP 503')
        }),
        adapter('de', async () => LINK),
      ],
    })
    expect(kinds(await runWatchMarkets({ repoRoot: repo }, d))).toEqual(['failed', 'merged'])
    expect(d.issues.ensure).toHaveBeenCalledTimes(1)
    expect(d.issues.ensure).toHaveBeenCalledWith(
      marketIssueTitle('ca', SEASON),
      expect.stringContaining('HTTP 503'),
    )
  })

  it('opens an issue for a list that lost rows, and never allows it by itself', async () => {
    await save()
    const d = deps({
      ingest: vi.fn(async () => {
        throw new MarketRevisionError('drops 404 of the 504 saved de rows')
      }),
    })
    expect(kinds(await runWatchMarkets({ repoRoot: repo }, d))).toEqual(['failed'])
    expect(d.ingest).toHaveBeenCalledWith(expect.not.objectContaining({ allowRemovals: true }))
    expect(d.issues.ensure).toHaveBeenCalledWith(
      marketIssueTitle('de', SEASON),
      expect.stringMatching(/drops 404[^]*allow-removals/),
    )
  })

  it('touches no issue on a dry run, and survives the issue API failing', async () => {
    const quiet = deps()
    await runWatchMarkets({ repoRoot: repo, dryRun: true }, quiet)
    expect(quiet.issues.close).not.toHaveBeenCalled()
    const broken = deps()
    vi.mocked(broken.issues.close).mockRejectedValue(new Error('rate limited'))
    expect(kinds(await runWatchMarkets({ repoRoot: repo }, broken))).toEqual(['merged'])
    expect(broken.log).toHaveBeenCalledWith('updating the de issue failed: rate limited')
  })
})
