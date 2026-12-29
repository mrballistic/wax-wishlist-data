import type { MarketAdapter } from '../adapter.js'
import { fetchList } from '../fetch.js'

import { hasTable, parseGermanList } from './parse.js'

const SITE = 'https://www.recordstoredaygermany.de'

/**
 * Germany's April list has a page of its own each year. The Black Friday list
 * is a news post at a dated address (/2026/10/06/black-friday-2026/), so it
 * can't be worked out in advance: merge it by hand with its URL.
 */
export function germanListUrl(seasonId: string): string | null {
  const year = /^(\d{4})-april$/.exec(seasonId)?.[1]
  return year ? `${SITE}/exklusive-releases/releases-zum-rsd-${year}/` : null
}

/** recordstoredaygermany.de, which also serves Austria and Switzerland. */
export const germany: MarketAdapter = {
  code: 'de',
  // 2026: 504 rows in April, 139 on Black Friday.
  minRows: 50,
  // 2026: 48% in April, 92% on Black Friday. Against the wrong event: 7% at most.
  minMatchShare: 0.3,
  async discover(seasonId, fetchImpl = fetch) {
    const url = germanListUrl(seasonId)
    if (!url) return { missing: 'the list is a news post at a dated address', manual: true }
    const page = await fetchList(url, fetchImpl)
    if (!page) return { missing: `${url} was not found` }
    // WordPress sends an unknown address on to its best guess, which could be
    // last year's list.
    if (!page.url.includes(seasonId.slice(0, 4))) {
      return { missing: `${url} leads to ${page.url}` }
    }
    // A page put up before its list, or a block page or a redesign: the
    // watcher knows which of these to expect.
    if (!hasTable(page.body.toString('utf8'))) return { missing: `${url} has no table` }
    // The site sends no ETag, so the watcher has to compare the rows.
    return { url, body: page.body, ...(page.etag ? { etag: page.etag } : {}) }
  },
  parse: async (body) => parseGermanList(body.toString('utf8')),
}
