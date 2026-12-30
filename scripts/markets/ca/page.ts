import { decodeEntities, htmlToText, isWebAddress } from '../text.js'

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

/** An attribute as written, entities decoded, whitespace and all. */
const rawAttr = (tag: string, name: string): string =>
  decodeEntities(new RegExp(`\\s${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`).exec(tag)?.[2] ?? '')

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

const SITE = 'recordstoredaycanada.ca'

/** A link on their own site as a full https address, or null when it isn't one. */
function ownAddress(href: string, page: string): string | null {
  // The URL parser would quietly drop a line break.
  if (href === '' || /[\s\p{Cc}]/u.test(href) || !URL.canParse(href, page)) return null
  const url = new URL(href, page)
  if (![SITE, `www.${SITE}`].includes(url.hostname) || url.port || url.username) return null
  if (url.protocol === 'http:') url.protocol = 'https:'
  url.hash = ''
  return url.protocol === 'https:' ? url.href : null
}

/**
 * The PDF of the same list that the page links, or null when it links none.
 * Throws when it seems to have one that can't be used: without it the merge
 * would go on with no labels and nobody would know.
 */
export function pdfUrl(html: string, page: string): string | null {
  const links = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)]
    .map(([a, text = '']) => ({
      href: rawAttr(/^<a\b[^>]*>/.exec(a)?.[0] ?? '', 'href'),
      text: htmlToText(text),
    }))
    .filter(({ href, text }) => /\.pdf\s*(?:[?#]|$)/i.test(href) || /\bPDF\b/i.test(text))
  // The press kit may be a PDF too.
  const lists = links.filter(({ text }) => /\blist\b/i.test(text))
  const wanted = lists.length > 0 ? lists : links
  const usable = wanted.map(({ href }) => ownAddress(href, page)).find((url) => url !== null)
  if (usable) return usable
  if (wanted.length > 0 || /\.pdf\b/i.test(html)) {
    throw new CanadianListParseError(
      `the page has a PDF link that can’t be used: ${wanted[0]?.href || 'not in a link'}`,
    )
  }
  return null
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
    const cover = rawAttr(/<img\b[^>]*>/.exec(text)?.[0] ?? '', 'src')
    cards.push({
      url: attr(/^<a[^>]*>/.exec(text)?.[0] ?? '', 'href'),
      section,
      artist: span(text, 'release-card__artist'),
      title: span(text, 'release-card__title'),
      format: span(text, 'release-card__format'),
      badge: span(text, 'badge'),
      ...(isWebAddress(cover) ? { coverUrl: cover } : {}),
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
