import { USER_AGENT } from '../markets/fetch.js'

const API = 'https://api.discogs.com'
/** Discogs allows 60 requests a minute with a key. */
const INTERVAL_MS = 1100
const TIMEOUT_MS = 30_000
const MAX_TRIES = 4
const WINDOW_MS = 60_000

export interface SearchHit {
  id: number
  /** "Artist - Title". */
  title: string
}
export interface SearchPage {
  results: SearchHit[]
  /** How many there are in all, which can be more than `results`. */
  total: number
}
export interface DiscogsRelease {
  id: number
  uri?: string
  title: string
  artists?: { name: string; anv?: string }[]
  year?: number
  released?: string
  country?: string
  formats?: { name: string; qty?: string; text?: string; descriptions?: string[] }[]
  labels?: { id?: number; name: string; catno?: string }[]
  identifiers?: { type: string; value: string; description?: string }[]
}
export interface DiscogsLabel {
  name: string
  parent_label?: { id: number; name: string }
}

export interface DiscogsClient {
  search(params: Record<string, string>): Promise<SearchPage>
  release(id: number): Promise<DiscogsRelease>
  label(id: number): Promise<DiscogsLabel>
}

/** The key was refused: no use asking for the rest. */
export class DiscogsAuthError extends Error {
  override name = 'DiscogsAuthError'
}

/**
 * Discogs' API, one request at a time and under its limit. The key goes in a
 * header, to that host alone, and is in no message.
 */
export function createDiscogsClient(opts: {
  key: string
  secret: string
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
}): DiscogsClient {
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  let first = true

  async function get(path: string, params: Record<string, string> = {}): Promise<unknown> {
    const url = new URL(path, API)
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
    for (let attempt = 1; ; attempt++) {
      if (!first) await sleep(INTERVAL_MS)
      first = false
      const res = await (opts.fetchImpl ?? fetch)(url, {
        headers: {
          Authorization: `Discogs key=${opts.key}, secret=${opts.secret}`,
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
        },
        // Nowhere else gets the key.
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const left = Number(res.headers.get('x-discogs-ratelimit-remaining') ?? NaN)
      if (res.ok) {
        const body: unknown = await res.json()
        if (left <= 1) await sleep(WINDOW_MS)
        return body
      }
      res.body?.cancel().catch(() => {})
      if (res.status === 401 || res.status === 403) {
        throw new DiscogsAuthError(`Discogs refused the key: HTTP ${res.status}`)
      }
      if ((res.status !== 429 && res.status < 500) || attempt >= MAX_TRIES) {
        throw new Error(`HTTP ${res.status} from Discogs for ${url.pathname}`)
      }
      await sleep(res.status === 429 ? WINDOW_MS : INTERVAL_MS * 2 ** attempt)
    }
  }

  return {
    async search(params) {
      const body = (await get('/database/search', {
        type: 'release',
        per_page: '100',
        ...params,
      })) as { results?: SearchHit[]; pagination?: { items?: number } }
      const results = body.results ?? []
      return { results, total: body.pagination?.items ?? results.length }
    },
    release: async (id) => (await get(`/releases/${id}`)) as DiscogsRelease,
    label: async (id) => (await get(`/labels/${id}`)) as DiscogsLabel,
  }
}
