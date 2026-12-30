import type { MarketAdapter } from '../adapter.js'
import { fetchList } from '../fetch.js'

import { canonicalUrl, statedCount } from './page.js'
import { parseCanadianList } from './parse.js'

const SITE = 'https://recordstoredaycanada.ca'

/** Both events have a page of their own each year. */
export function canadianListUrl(seasonId: string): string {
  const [, year, month] = /^(\d{4})-(april|november)$/.exec(seasonId) ?? []
  if (!year) throw new Error(`Unknown season "${seasonId}"`)
  return `${SITE}/${month === 'april' ? 'record-store-day' : 'black-friday'}/${year}`
}

/**
 * recordstoredaycanada.ca. What its organizers allow is in docs/markets.md:
 * artist, title, label, format, and covers nobody else has; no descriptions;
 * one or two requests a day.
 */
export const canada: MarketAdapter = {
  code: 'ca',
  // 2026: 282 in April. The smallest April list since 2018 had 159.
  minRows: 100,
  minMatchShare: 0.3,
  optIn: 'WATCH_CANADA',
  coversAreLastResort: true,
  rules: (seasonId) =>
    // The Black Friday page shows Canada's own titles and sends people to the
    // US list for the rest. It may show nothing the US has, so the page's
    // address, not the match share, is what says it's the right event.
    seasonId.endsWith('-november')
      ? { basedOn: 'us', minRows: 3, maxRows: 60, minMatchShare: 0 }
      : {},
  async discover(seasonId, fetchImpl = fetch) {
    const url = canadianListUrl(seasonId)
    const page = await fetchList(url, fetchImpl)
    if (!page) return { missing: `${url} was not found` }
    const html = page.body.toString('utf8')
    const own = canonicalUrl(html)
    if (own === null)
      throw new Error(`${url} is no longer the page it was: it doesn’t give its own address`)
    if (own !== url) return { missing: `${url} leads to ${own}` }
    // Put up before its list. A page that says nothing about a count has
    // changed, and `parse` throws on it.
    if (statedCount(html) === 0) return { missing: `${url} shows no releases yet` }
    return { url, body: page.body, ...(page.etag ? { etag: page.etag } : {}) }
  },
  parse: (body, context) =>
    parseCanadianList(body.toString('utf8'), canadianListUrl(context.seasonId), context),
}
