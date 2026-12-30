import { slugify } from '../../extract/finalize.js'
import type { MarketRow } from '../../types.js'
import type { ParseContext, ParsedMarketList, SkippedRow } from '../adapter.js'
import { recase, straightInches } from '../text.js'

import { canonicalUrl, CanadianListParseError, type Card, parseCards, pdfUrl } from './page.js'
import { parsePdf, type PdfRow } from './pdf.js'

const PICTURE_DISC = 'Picture Disc'

/** A bracketed note that is only the event's name. */
const EVENT_TAG = /^RSD(?:\s+20\d\d)?$/i
/** A bracketed note about the pressing, not the record. */
const PRESSING_NOTE = /\b(?:vinyl|colou?r(?:ed)?|\d*x?lp|picture disc|splatter)\b/i
const NOT_PRESSING = /edition|remix|version|anniversary|expanded|remaster|bonus/i

/**
 * "Tusk (PURPLE / CRYSTAL CLEAR VINYL)" is a pressing of "Tusk": the note goes
 * to the format, so the record has the id it would have on another list.
 */
export function splitTitle(printed: string): { title: string; notes: string[] } {
  const notes: string[] = []
  const title = straightInches(printed)
    .replace(
      /\s*(?:\(([^()]*)\)|\[([^[\]]*)\])/g,
      (all: string, round?: string, square?: string) => {
        const inside = (round ?? square ?? '').trim()
        if (EVENT_TAG.test(inside)) return ''
        if (!PRESSING_NOTE.test(inside) || NOT_PRESSING.test(inside)) return all
        notes.push(inside)
        return ''
      },
    )
    .replace(/\s+/g, ' ')
    .trim()
  // A record can be called "(Vinyl)".
  return title === '' ? { title: printed, notes: [] } : { title, notes }
}

/** The page's format, with the notes about the pressing that its title carries. */
export function canadianFormat(printed: string, notes: string[]): string {
  let format = straightInches(printed)
    .replace(/^Tun?r?ntable$/i, 'Turntable')
    .replace(/^Box set$/i, 'Box Set')
  for (const note of notes) {
    let text = recase(note)
      .replace(/\b(?:\d+"|\d*\s?x?\s?LP\b)/g, '')
      .replace(/\bvinyl\b/g, 'Vinyl')
      .replace(/\s+/g, ' ')
      .trim()
    if (/^Single\b/i.test(text) && /"$/.test(format)) {
      format = `${format} Single`
      text = text.replace(/^Single\s*/i, '')
    }
    if (/^Picture Disc\b/i.test(text)) format = `${format} ${PICTURE_DISC}`
    else if (text !== '') format = `${format} (${text})`
  }
  return format || 'Vinyl'
}

const cleanLabel = (s: string): string =>
  s
    .replace(/\s+[-–]\s+(?:RSD|Domestic)$/i, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Same record, as the page and the PDF print it: they differ in little but punctuation. */
const nameOf = (r: { artist: string; title: string }): string => slugify(`${r.artist} ${r.title}`)

const isCd = (format: string): boolean => /CD/i.test(format)

/** Each card's row in the PDF. Several pressings of one title pair CD with CD, then in order. */
function pair(cards: Card[], pdf: PdfRow[]): { of: Map<Card, PdfRow>; left: PdfRow[] } {
  const left = [...pdf]
  const of = new Map<Card, PdfRow>()
  for (const strict of [true, false]) {
    for (const card of cards) {
      if (of.has(card)) continue
      const i = left.findIndex(
        (r) => nameOf(r) === nameOf(card) && (!strict || isCd(r.format) === isCd(card.format)),
      )
      if (i < 0) continue
      of.set(card, left[i] as PdfRow)
      left.splice(i, 1)
    }
  }
  return { of, left }
}

function toRow(card: Card, pdf: PdfRow | undefined): MarketRow {
  const { title, notes } = splitTitle(card.title)
  const format = canadianFormat(card.format, notes)
  // Two pressings of a title can look the same on the page.
  const picture = /picture disc/i.test(pdf?.format ?? '') && !format.includes(PICTURE_DISC)
  return {
    artist: card.artist,
    title,
    label: cleanLabel(pdf?.label ?? ''),
    format: picture ? `${format} ${PICTURE_DISC}` : format,
    ...(card.coverUrl ? { coverUrl: card.coverUrl } : {}),
  }
}

/** Share of the page's records its PDF must have. 2026: 98% in April, all on Black Friday. */
const MIN_PAIRED = 0.8

/** A row without what comes from the PDF. */
const pageOnly = (row: MarketRow): string =>
  JSON.stringify([row.artist, row.title, row.format.replace(` ${PICTURE_DISC}`, ''), row.coverUrl])

/**
 * Parse one of recordstoredaycanada.ca's list pages, a grid of cards with a
 * cover, artist, title and format, and take the labels from the PDF it links.
 *
 * The PDF is fetched only when the page's records differ from the saved ones
 * (or some have no label yet), so a day costs one request or two.
 *
 * The page links each record's own page, which has a description. Nothing
 * here opens those: we may not use the descriptions.
 */
export async function parseCanadianList(
  html: string,
  url: string,
  { saved, fetchMore }: ParseContext,
): Promise<ParsedMarketList> {
  const own = canonicalUrl(html)
  if (own !== url) {
    throw new CanadianListParseError(
      `expected the page ${url}, but this one is ${own ?? 'unnamed'}`,
    )
  }
  const cards = parseCards(html)
  const nameless = cards.find((c) => !c.artist || !c.title)
  if (nameless) throw new CanadianListParseError(`${nameless.url} has no artist or title`)
  if (!cards.some((c) => c.format)) {
    throw new CanadianListParseError('no record on the page has a format')
  }

  const bare = cards.map((c) => toRow(c, undefined))
  const same = saved?.map(pageOnly).join() === bare.map(pageOnly).join()
  if (saved && same && saved.every((r) => r.label !== '')) return { rows: saved, skipped: [] }

  const link = pdfUrl(html, url)
  if (!link) {
    if (saved?.some((r) => r.label !== '')) {
      throw new CanadianListParseError('the page no longer links its PDF, which has the labels')
    }
    return { rows: bare, skipped: [] }
  }
  const pdf = await fetchMore(link)
  if (!pdf) throw new CanadianListParseError(`the page links ${link}, which was not found`)
  const { of, left } = pair(cards, await parsePdf(pdf.body))
  // A PDF of another list, or a layout this can't read.
  if (of.size < cards.length * MIN_PAIRED) {
    throw new CanadianListParseError(
      `only ${of.size} of the page’s ${cards.length} records are in its PDF (${link})`,
    )
  }
  const skipped: SkippedRow[] = left.map((r) => ({
    row: `${r.artist}: ${r.title} (${r.format})`,
    reason: 'in the PDF but not on the page',
  }))
  return { rows: cards.map((c) => toRow(c, of.get(c))), skipped }
}
