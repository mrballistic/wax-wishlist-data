import { describe, expect, it, vi } from 'vitest'

import { germanListUrl, germany } from '../../scripts/markets/de/index.js'

const TABLE = '<table><tbody></tbody></table>'
const respond = (body: string | null, init?: ResponseInit, url?: string) =>
  vi.fn(async () => {
    const res = new Response(body, init)
    if (url) Object.defineProperty(res, 'url', { value: url })
    return res
  })
const discover = (f: ReturnType<typeof respond>, seasonId = '2027-april') =>
  germany.discover(seasonId, f as unknown as typeof fetch)

describe('germany.discover', () => {
  it('finds the April page once it has a table, in one request that says who is asking', async () => {
    const f = respond(TABLE)
    const link = await discover(f)
    if (!('url' in link)) throw new Error('no link')
    expect(link).toEqual({
      url: 'https://www.recordstoredaygermany.de/exklusive-releases/releases-zum-rsd-2027/',
      body: Buffer.from(TABLE),
    })
    expect(f).toHaveBeenCalledTimes(1)
    expect(f).toHaveBeenCalledWith(
      link.url,
      expect.objectContaining({
        headers: { 'User-Agent': expect.stringContaining('wax-wishlist-data') },
      }),
    )
    expect(await discover(respond(TABLE, { headers: { etag: '"x"' } }))).toMatchObject({
      etag: '"x"',
    })
  })

  it.each([
    ['missing', respond(null, { status: 404 }), /not found/],
    ['without a list', respond('<p>Bald mehr</p>'), /no table/],
    [
      'redirected to another year’s',
      respond(TABLE, {}, 'https://example.com/releases-zum-rsd-2026/'),
      /leads to https:\/\/example\.com\/releases-zum-rsd-2026\//,
    ],
  ])('says why there is no list when the page is %s', async (_, f, why) => {
    expect(await discover(f)).toEqual({ missing: expect.stringMatching(why) })
  })

  it('throws when the site is down, so the watcher can say so', async () => {
    await expect(discover(respond(null, { status: 503 }))).rejects.toThrow(/HTTP 503/)
  })

  it('asks for nothing on Black Friday, whose address can’t be known in advance', async () => {
    const f = respond(TABLE)
    expect(germanListUrl('2027-november')).toBeNull()
    expect(await discover(f, '2027-november')).toEqual({
      missing: expect.any(String),
      manual: true,
    })
    expect(f).not.toHaveBeenCalled()
  })
})
