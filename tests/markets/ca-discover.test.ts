import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { canada, canadianListUrl } from '../../scripts/markets/ca/index.js'
import { fetchList } from '../../scripts/markets/fetch.js'
import { ADAPTERS } from '../../scripts/markets/index.js'
import { watched } from '../../scripts/watch-markets.js'
import { APRIL_PAGE, APRIL_URL, FRIDAY_PAGE, FRIDAY_URL } from '../helpers/canada.js'

const respond = (body: string | null, init?: ResponseInit) =>
  vi.fn<typeof fetch>(async () => new Response(body, init))
const discover = (f: ReturnType<typeof respond>, seasonId = '2026-april') =>
  canada.discover(seasonId, f)

beforeEach(() => vi.stubEnv('WATCH_CANADA', 'on'))
afterEach(() => vi.unstubAllEnvs())

describe('Canada’s switch', () => {
  const urls = [
    APRIL_URL,
    'http://recordstoredaycanada.ca/a.jpg',
    'https://www.recordstoredaycanada.ca/a.jpg',
    'https://RecordStoreDayCanada.ca./a.pdf',
  ]

  it.each(['', 'off', 'true'])(
    'at “%s” lets no request out, for a list or a cover',
    async (value) => {
      vi.stubEnv('WATCH_CANADA', value)
      const f = respond('x')
      for (const url of urls) await expect(fetchList(url, f)).rejects.toThrow(/WATCH_CANADA isn’t/)
      await expect(discover(f)).rejects.toThrow(/WATCH_CANADA isn’t/)
      expect(f).not.toHaveBeenCalled()
      // Nobody else's site has it.
      await fetchList('https://www.recordstoredaygermany.de/a.jpg', f)
      await fetchList('https://notrecordstoredaycanada.ca/a.jpg', f)
      expect(f).toHaveBeenCalledTimes(2)
    },
  )

  it('at “on” lets them out', async () => {
    const f = respond('x')
    for (const url of urls) await fetchList(url, f)
    expect(f).toHaveBeenCalledTimes(urls.length)
  })
})

describe('canada.discover', () => {
  it('knows both events’ addresses, and asks once, saying who it is', async () => {
    expect(canadianListUrl('2027-april')).toBe(
      'https://recordstoredaycanada.ca/record-store-day/2027',
    )
    expect(() => canadianListUrl('2027-june')).toThrow(/Unknown season/)
    const f = respond(APRIL_PAGE)
    expect(await discover(f)).toEqual({ url: APRIL_URL, body: Buffer.from(APRIL_PAGE) })
    expect(f.mock.calls).toEqual([
      [
        APRIL_URL,
        expect.objectContaining({
          headers: { 'User-Agent': expect.stringMatching(/^wax-wishlist-data\/.*github\.com/) },
        }),
      ],
    ])
    expect(await discover(respond(FRIDAY_PAGE), '2026-november')).toMatchObject({ url: FRIDAY_URL })
    expect(await discover(respond(APRIL_PAGE, { headers: { etag: '"x"' } }))).toMatchObject({
      etag: '"x"',
    })
  })

  it.each([
    ['missing', respond(null, { status: 404 }), /not found/],
    ['still last event’s', respond(FRIDAY_PAGE), /leads to .*black-friday\/2026/],
    ['empty so far', respond(APRIL_PAGE.replace('Showing 12', 'Showing 0')), /no releases yet/],
  ])('waits when the page is %s', async (_, f, why) => {
    expect(await discover(f)).toEqual({ missing: expect.stringMatching(why) })
  })

  it('throws when the site refuses, or the page isn’t what it was', async () => {
    await expect(discover(respond('Just a moment', { status: 403 }))).rejects.toThrow(/HTTP 403/)
    await expect(discover(respond('<p>New site</p>'))).rejects.toThrow(/its own address/)
  })
})

describe('watched', () => {
  const codes = (env: Record<string, string>): string[] => watched(ADAPTERS, env).map((a) => a.code)

  it('leaves Canada alone until its switch is on', () => {
    expect(codes({})).toEqual(['de'])
    for (const value of ['', 'off', 'true']) expect(codes({ WATCH_CANADA: value })).toEqual(['de'])
    expect(codes({ WATCH_CANADA: 'on' })).toEqual(['ca', 'de'])
  })
})
