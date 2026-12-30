import { describe, expect, it, vi } from 'vitest'

import { createDiscogsClient, DiscogsAuthError } from '../../scripts/barcodes/client.js'

const client = (...answers: Response[]) => {
  const fetchImpl = vi.fn<typeof fetch>(async () => answers.shift() ?? new Response('{}'))
  const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {})
  return {
    fetchImpl,
    sleep,
    api: createDiscogsClient({ key: 'KEY', secret: 'SECRET', fetchImpl, sleep }),
  }
}
const ok = (body: unknown, left = '50') =>
  new Response(JSON.stringify(body), { headers: { 'x-discogs-ratelimit-remaining': left } })

describe('createDiscogsClient', () => {
  it('searches releases, not masters, says who it is, and keeps the key in the header', async () => {
    const { api, fetchImpl } = client(
      ok({ results: [{ id: 1, title: 'A - T' }], pagination: { items: 7 } }),
    )
    expect(await api.search({ artist: 'A', year: '2026' })).toEqual({
      results: [{ id: 1, title: 'A - T' }],
      total: 7,
    })
    const [url, init] = fetchImpl.mock.calls[0] ?? []
    expect(String(url)).toBe(
      'https://api.discogs.com/database/search?type=release&per_page=100&artist=A&year=2026',
    )
    expect(init?.redirect).toBe('error')
    expect(init?.headers).toMatchObject({
      Authorization: 'Discogs key=KEY, secret=SECRET',
      'User-Agent': expect.stringMatching(/^wax-wishlist-data\/.*github\.com/),
    })
  })

  it('waits between requests, and longer when the limit is near', async () => {
    const { api, sleep } = client(ok({}), ok({}, '1'), ok({}))
    await api.release(1)
    await api.release(2)
    await api.label(3)
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1100, 60_000, 1100])
    // 60 a minute is the limit.
    expect(60_000 / 1100).toBeLessThan(60)
  })

  it('waits out a 429 and a hiccup, but not for ever', async () => {
    const busy = () => new Response(null, { status: 429 })
    const { api, sleep } = client(
      busy(),
      new Response(null, { status: 502 }),
      ok({ id: 5, title: 'T' }),
    )
    expect(await api.release(5)).toEqual({ id: 5, title: 'T' })
    expect(sleep.mock.calls.map(([ms]) => ms)).toContain(60_000)
    await expect(client(busy(), busy(), busy(), busy(), ok({})).api.release(5)).rejects.toThrow(
      /HTTP 429/,
    )
    await expect(client(new Response(null, { status: 404 })).api.release(5)).rejects.toThrow(
      'HTTP 404 from Discogs for /releases/5',
    )
  })

  it('stops at a refused key, without repeating it', async () => {
    const { api } = client(new Response(null, { status: 401 }))
    const error: unknown = await api.release(5).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(DiscogsAuthError)
    expect(String(error)).not.toMatch(/KEY|SECRET/)
  })
})
