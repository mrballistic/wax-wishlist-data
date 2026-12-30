import { assertMayFetch } from './switches.js'

/** Says who is asking, as the Discogs client does. */
export const USER_AGENT =
  'wax-wishlist-data/0.1 (+https://github.com/mrballistic/wax-wishlist-data)'
const TIMEOUT_MS = 60_000

export interface FetchedList {
  body: Buffer
  etag: string | null
  /** Where the request ended up after redirects. */
  url: string
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])
const MAX_REDIRECTS = 5

/** Where a redirect leads, or an error when that isn't an https address. */
function redirectTarget(res: Response, from: string): string {
  const header = res.headers.get('location') ?? ''
  // Header bytes arrive as Latin-1, as fetch itself reads them before following.
  const to = Buffer.from(header, 'latin1').toString('utf8')
  if (to === '' || !URL.canParse(to, from)) {
    throw new Error(`${from} redirects to no usable address`)
  }
  const { href, protocol } = new URL(to, from)
  if (protocol !== 'https:') throw new Error(`${from} redirects to ${href}, which isn’t https`)
  return href
}

/**
 * Download a list or a cover; null on 404. Throws on any other HTTP error, and
 * for a site whose switch is off. Follows redirects itself, so that the switch
 * is checked before every request and not only the first.
 */
export async function fetchList(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchedList | null> {
  // One limit for the whole chain.
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let at = url
  for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
    assertMayFetch(at)
    const res = await fetchImpl(at, {
      headers: { 'User-Agent': USER_AGENT },
      redirect: 'manual',
      signal,
    })
    if (REDIRECTS.has(res.status)) {
      // An unread body keeps the connection open. Nothing waits for the cancel.
      res.body?.cancel().catch(() => {})
      at = redirectTarget(res, at)
      continue
    }
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${at}`)
    return {
      body: Buffer.from(await res.arrayBuffer()),
      etag: res.headers.get('etag'),
      url: res.url || at,
    }
  }
  throw new Error(`${url} has more than ${MAX_REDIRECTS} redirects`)
}
