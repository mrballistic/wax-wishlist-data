import { htmlToText } from '../text.js'

export class CanadianListParseError extends Error {
  override name = 'CanadianListParseError'
}

export interface Card {
  /** The record's own page: tells apart two pressings printed alike. */
  url: string
  section: string
  artist: string
  title: string
  format: string
  badge: string
  coverUrl?: string
}

const attr = (tag: string, name: string): string =>
  htmlToText(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? '')

const span = (card: string, name: string): string =>
  htmlToText(new RegExp(`<span class="${name}[^"]*">([\\s\\S]*?)</span>`).exec(card)?.[1] ?? '')

/** The address the page gives as its own, which names the event and year. */
export const canonicalUrl = (html: string): string | null => {
  const tag = /<link rel="canonical"[^>]*>/.exec(html)?.[0]
  return tag ? attr(tag, 'href') : null
}

/** "Showing 17 releases" → 17; null when the page doesn't say. */
export function statedCount(html: string): number | null {
  const n = /Showing\s+([\d,]+)\s+releases?\b/.exec(html)?.[1]
  return n === undefined ? null : Number(n.replace(/,/g, ''))
}

/** The linked PDF of the same list, or null. */
export function pdfUrl(html: string): string | null {
  const href = /<a\b[^>]*\shref="(https:\/\/recordstoredaycanada\.ca\/[^"]+\.pdf)"/.exec(html)?.[1]
  return href ?? null
}

/** Every record on the page, as printed. Throws unless it finds as many as the page says there are. */
export function parseCards(html: string): Card[] {
  const cards: Card[] = []
  let section = ''
  const parts =
    /<h2 class="release-section">([\s\S]*?)<\/h2>|<a class="release-card"[^>]*>[\s\S]*?<\/a>/g
  for (const [text, heading] of html.matchAll(parts)) {
    if (heading !== undefined) {
      section = htmlToText(heading)
      continue
    }
    const cover = attr(/<img\b[^>]*>/.exec(text)?.[0] ?? '', 'src')
    cards.push({
      url: attr(/^<a[^>]*>/.exec(text)?.[0] ?? '', 'href'),
      section,
      artist: span(text, 'release-card__artist'),
      title: span(text, 'release-card__title'),
      format: span(text, 'release-card__format'),
      badge: span(text, 'badge'),
      ...(cover.startsWith('https://') && URL.canParse(cover) ? { coverUrl: cover } : {}),
    })
  }
  const stated = statedCount(html)
  if (stated === null) throw new CanadianListParseError('the page no longer says how many it shows')
  if (stated !== cards.length) {
    throw new CanadianListParseError(
      `the page says ${stated} releases, but ${cards.length} were read`,
    )
  }
  return cards
}
