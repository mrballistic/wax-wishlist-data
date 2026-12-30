import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchList } from '../../scripts/markets/fetch.js'

const CANADA = 'https://recordstoredaycanada.ca/a.jpg'
/** A web where each address sends you to another, and any other answers "ok". */
const web = (hops: Record<string, string | null>, status = 302) =>
  vi.fn<typeof fetch>(async (input) => {
    const to = hops[String(input)]
    if (to === undefined) return new Response('ok', { headers: { etag: '"e"' } })
    return new Response(null, { status, headers: to === null ? {} : { location: to } })
  })
const asked = (f: ReturnType<typeof web>): string[] => f.mock.calls.map(([url]) => String(url))

beforeEach(() => vi.stubEnv('WATCH_CANADA', ''))
afterEach(() => vi.unstubAllEnvs())

describe('fetchList and redirects', () => {
  it.each([301, 302, 303, 307, 308])('follows a %i, and says where it ended up', async (status) => {
    const f = web(
      { 'http://a.test/x/1': 'https://b.test/y/2', 'https://b.test/y/2': '3?q' },
      status,
    )
    expect(await fetchList('http://a.test/x/1', f)).toEqual({
      body: Buffer.from('ok'),
      etag: '"e"',
      url: 'https://b.test/y/3?q',
    })
    expect(asked(f)).toEqual(['http://a.test/x/1', 'https://b.test/y/2', 'https://b.test/y/3?q'])
    for (const [, init] of f.mock.calls) expect(init?.redirect).toBe('manual')
  })

  it('doesn’t follow one to Canada’s site while its switch is off, at any hop', async () => {
    const chains: Record<string, string>[] = [
      { 'https://a.test/': CANADA },
      { 'https://a.test/': '/b', 'https://a.test/b': '//www.recordstoredaycanada.ca/a.jpg' },
    ]
    for (const hops of chains) {
      const f = web(hops)
      await expect(fetchList('https://a.test/', f)).rejects.toThrow(/WATCH_CANADA isn’t "on"/)
      expect(asked(f).filter((url) => url.includes('canada'))).toEqual([])
    }
    vi.stubEnv('WATCH_CANADA', 'on')
    expect(await fetchList('https://a.test/', web({ 'https://a.test/': CANADA }))).toMatchObject({
      url: CANADA,
    })
  })

  it.each([
    ['plain http', 'http://b.test/', /isn’t https/],
    ['a file', 'file:///etc/passwd', /isn’t https/],
    ['nowhere', null, /no usable address/],
    ['nonsense', 'https://', /no usable address/],
  ])('stops at a redirect to %s', async (_, to, why) => {
    const f = web({ 'https://a.test/': to })
    await expect(fetchList('https://a.test/', f)).rejects.toThrow(why)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('follows five, and not a sixth', async () => {
    const chain = (n: number): Record<string, string> =>
      Object.fromEntries(
        Array.from({ length: n }, (_, i) => [`https://a.test/${i}`, `https://a.test/${i + 1}`]),
      )
    expect(await fetchList('https://a.test/0', web(chain(5)))).toMatchObject({
      url: 'https://a.test/5',
    })
    const f = web(chain(6))
    await expect(fetchList('https://a.test/0', f)).rejects.toThrow(/more than 5 redirects/)
    expect(f).toHaveBeenCalledTimes(6)
  })

  it('has one time limit for the whole chain', async () => {
    const f = web({ 'https://a.test/': '/b', 'https://a.test/b': '/c' })
    await fetchList('https://a.test/', f)
    const signals = new Set(f.mock.calls.map(([, init]) => init?.signal))
    expect(signals.size).toBe(1)
    expect([...signals][0]).toBeInstanceOf(AbortSignal)
  })

  it('still answers null for a 404, also after a redirect', async () => {
    const f = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('gone')
        ? new Response(null, { status: 404 })
        : new Response(null, { status: 302, headers: { location: '/gone' } }),
    )
    expect(await fetchList('https://a.test/', f)).toBeNull()
  })
})
