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

/** Download a list or a cover; null on 404. Throws on any other HTTP error, and for a site whose switch is off. */
export async function fetchList(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchedList | null> {
  assertMayFetch(url)
  const res = await fetchImpl(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`)
  return {
    body: Buffer.from(await res.arrayBuffer()),
    etag: res.headers.get('etag'),
    url: res.url || url,
  }
}
