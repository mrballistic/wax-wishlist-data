import type { MarketRow } from '../../types.js'
import type { ParsedMarketList, SkippedRow } from '../adapter.js'
import {
  decodeEntities,
  fixApostrophes,
  htmlToText,
  recase,
  straightInches,
  uninvertArtist,
} from '../text.js'

export class GermanListParseError extends Error {
  override name = 'GermanListParseError'
}

/**
 * The release table's columns, in order. Matched by prefix, because the
 * Black Friday page prints "INHALT (Anzahl)" and "RELEASEDATUM".
 */
const HEADERS = [
  'COVER',
  'INTERPRET:IN',
  'TITEL',
  'INFO',
  'FORMAT',
  'INHALT',
  'LABEL',
  'GENRE',
  'RELEASE',
  'VERTRIEB',
] as const

/** Words that only say "this is a Record Store Day record", inside a bracketed tag. */
const EVENT_WORDS =
  /\b(?:RSD\s+UK\s*\/\s*ROW\s+Wide|Record Store Day|Black Friday|RSD\s*BF|RSDBF|RSD|BF|Talent|Exclusive|EX|Edition|Edit|Ltd)(?=\b|\d)\.?|\b20\d\d\b|(?<=RSD|BF|\s|^)\d\d\b|[[\]]/gi
/** A bracketed note is an event tag when it names the event. */
const EVENT_TAG = /\bRSD|\bBF\s?\d\d\b|Record Store Day|War Child/i
/** A bracketed note that describes the pressing, not the record. */
const PRESSING_NOTE =
  /\b(?:vinyl|colou?red|lp|\d*x?lp|cd|picture disc|splatter|merge)\b|\bcol\.|^\d+"/i
const NOT_PRESSING = /edition|remix|version|anniversary|expanded|remaster|feat\.|bonus/i
const FORMAT_ONLY = /^(?:\d\s?x?\s?)?(?:vinyl|lp|cd|\d+")(?:\s+(?:single|vinyl))?$/i

/**
 * Split what the list prints in the title column into the title itself and
 * notes about the pressing. "Tusk (Colored)" and "Natural History (Purple RSD
 * Edit. 2026)" are pressings of "Tusk" and "Natural History": leaving the
 * note in would also give the record a different id from other countries'.
 */
export function splitTitle(raw: string): { title: string; notes: string[] } {
  const notes: string[] = []
  const note = (s: string): void => {
    const text = s.replace(/\s+/g, ' ').replace(/^[\s,–-]+|[\s,–-]+$/g, '')
    if (text !== '' && !FORMAT_ONLY.test(text)) notes.push(text)
  }
  const title = raw
    .replace(
      /\s*(?:\(([^()]*)\)|\[([^[\]]*)\])/g,
      (all: string, round?: string, square?: string) => {
        const inside = (round ?? square ?? '').trim()
        if (EVENT_TAG.test(inside)) {
          note(inside.replace(/War Child Titel/i, '').replace(EVENT_WORDS, ' '))
          return ''
        }
        if (PRESSING_NOTE.test(inside) && !NOT_PRESSING.test(inside)) {
          note(inside)
          return ''
        }
        return all
      },
    )
    .replace(/\s+[–-]\s*(?:RSD|Record Store Day)\b.*$/i, '')
    .replace(/\s+Record Store Day\s+20\d\d$/i, '')
    .replace(/\s+[–-]\s*(Colou?red)$/i, (_, c: string) => {
      note(c)
      return ''
    })
    .replace(/\s+/g, ' ')
    .trim()
  return { title, notes }
}

/** "Limited 2 x 140g 12" Red vinyl album." → "2xLP, 140g, Red Vinyl". Null for any other shape. */
function warnerFormat(s: string): string | null {
  const m = /^(?:Limited\s+)?(?:(\d+)\s?x\s?)?(\d+)g\s+(\d+)"?\s*(.*)$/i.exec(s)
  if (!m) return null
  const [, count = '1', grams, inches, rest = ''] = m
  const n = Number(count)
  const single = /\b(maxi single|single|EP)\b/i.exec(rest)?.[1]
  const kind = single
    ? `${inches}" ${single.toLowerCase() === 'ep' ? 'EP' : capitals(single)}`
    : inches === '12'
      ? 'LP'
      : `${inches}"`
  const colour = rest
    .replace(/\bcolou?r tbc\b/i, '')
    .replace(/\b(?:tbc|\d+)?\s*track\b/i, '')
    .replace(/\b(?:vinyl|album|maxi|single|EP|box)\b/gi, '')
    .replace(/[.,\s]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return [
    `${n > 1 ? `${n}x` : ''}${kind}${/\bbox\b/i.test(rest) ? ' Box Set' : ''}`,
    `${grams}g`,
    ...(colour ? [`${capitals(colour)} Vinyl`] : []),
  ].join(', ')
}

const capitals = (s: string): string =>
  s.replace(/(^|\s)(\p{Ll})/gu, (_, gap: string, c: string) => gap + c.toUpperCase())

/**
 * The FORMAT column in the US list's conventions. `discs` is the INHALT
 * column: the list often prints a bare "LP" for a double album and puts the
 * 2 there.
 */
export function germanFormat(raw: string, discs: number | null, notes: string[] = []): string {
  let s = straightInches(raw)
    .replace(/_/g, '')
    .replace(/ex-US ONLY\s*:?/gi, '')
    .replace(/\bPricing updated\b\.?|\bRetail\b\.?/gi, '')
    .replace(/[,.]?\s*(?:Black Friday\s+)?RSD(?:\s+BF)?\s+20\d\d\.?/gi, '.')
    // Sony's sheet carries notes to the trade.
    .replace(
      /[\s–-]*\b(?:breakout from|first time on vinyl|\d+th birthday|Volume \d+ compilation)\b.*$/i,
      '',
    )
    .replace(/\bon colou?r vinyl tbc\b/gi, 'Colored Vinyl')
    .replace(/\bcolou?r(?: vinyl)? tbc(?: vinyl)?\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,:–-]+|[\s.,:–-]+$/g, '')

  s = warnerFormat(s) ?? s
  s = s
    .replace(/\b(\d+)\s?(LP|CD)\b/gi, (_, n: string, k: string) =>
      Number(n) > 1 ? `${n}x${k.toUpperCase()}` : k.toUpperCase(),
    )
    .replace(/\blp\b/g, 'LP')
    .replace(/^VINYL\s+(?=LP|\d)/i, '')
    .replace(/^Album$/i, 'LP')
    .replace(/^(col\.\s*)?Picture LP/i, 'LP Picture Disc')
    .replace(/^(\d+"|LP) PD$/i, '$1 Picture Disc')
  // "col. 2LP (red)": the colour follows. "col. 2LP": it doesn't.
  if (/^col\b\.?/i.test(s)) {
    s = s.replace(/^col\b\.?\s*/i, '')
    s = s.includes('(') ? s : `${s}, Colored Vinyl`
  }
  s = s.replace(/(\S)\(/g, '$1 (').replace(/\(\s+/g, '(')
  if (s.startsWith('(')) s = `Vinyl ${s}`

  const bare = /^(?:LP|CD|\d+")(?![\w"])/.test(s)
  if (discs !== null && discs > 1 && bare && !s.includes('+')) s = `${discs}x${s}`

  for (const n of notes) {
    if (/^LP \+ /.test(n)) {
      s = n
      continue
    }
    const pressing = n
      .replace(/\b\d*\s?x?\s?LP\b/gi, '')
      .replace(/\bcol\./gi, '')
      .replace(/\s+/g, ' ')
      .replace(/^[\s–-]+|[\s–-]+$/g, '')
    const text = /^(?:vinyl)?$/i.test(pressing) ? 'Colored' : recase(pressing)
    if (s.toLowerCase().includes(text.toLowerCase())) continue
    s = text === 'Picture Disc' ? `${s} ${text}` : `${s} (${text})`
  }
  return s.trim() || 'Vinyl'
}

/**
 * Undo a spreadsheet's quoting: a cell with quotation marks in it was exported
 * as `"… ""Homeboy"" …"`, which WordPress then turned into `„… „“Homeboy““ …“`.
 */
export function unquoteCell(s: string): string {
  const wrapped = /^„([\s\S]*)“$/.exec(s)?.[1]
  if (wrapped === undefined) return s
  const doubled = /„“|““/.test(wrapped)
  if (!doubled && /[„“]/.test(wrapped)) return s
  return wrapped.replace(/„“/g, '„').replace(/““/g, '“').trim()
}

/** A record that calls itself an EP or single: at the end of its title, or first thing in its description. */
const SHORT_TITLE = /\b(?:EP|single)\W*$/i
const SHORT_DESCRIPTION = /^\W*(?:7|10|12)"\s*(?:vinyl\s+)?(?:EP|single)\b/i
/** Any mention of more than one disc. */
const SEVERAL_DISCS =
  /\b(?:[2-9]|two|three|zwei|drei)[\s-]?(?:x|LPs?|EPs?|CDs?|discs?|vinyls?)\b|\b(?:double|doppel|zweite|box|set)/i

/**
 * The INHALT column's disc count, or null when it can't be right: an EP or
 * single is one disc unless something else on the row says otherwise. The
 * 2026 list gives "French Dogs EP", one 12", a 3.
 */
function discCount(cell: string, title: string, description: string): number | null {
  if (!/^\d+$/.test(cell)) return null
  const short = SHORT_TITLE.test(title) || SHORT_DESCRIPTION.test(straightInches(description))
  return short && !SEVERAL_DISCS.test(`${title} ${description}`) ? null : Number(cell)
}

const cells = (row: string, tag: 'td' | 'th'): string[] =>
  [...row.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => m[1] ?? '')

function coverUrl(cell: string): string | undefined {
  const src = /<img\b[^>]*?\ssrc="([^"]+)"/.exec(cell)?.[1]
  const url = src ? decodeEntities(src) : ''
  return url.startsWith('https://') && URL.canParse(url) ? url : undefined
}

/** The organizer's note on a record it lists but that isn't an exclusive. */
const NOT_EXCLUSIVE_MARK = /\(?\bnot RSD exclusive\b\)?\.?/i

/** The page has a table at all: false on a page put up before its list. */
export const hasTable = (html: string): boolean => /<table\b/.test(html)

/**
 * Parse recordstoredaygermany.de's release table: ten columns, one record per
 * row. Small, fixed schema, so no HTML dependency (as scripts/watch/bucket.ts
 * does for S3 listings); a page with any other columns throws.
 *
 * The list is typed in by hand from several distributors' sheets, each with
 * its own habits, so most of the work is bringing rows to one style: names in
 * natural order and case, event tags and pressing notes out of the title.
 */
export function parseGermanList(html: string): ParsedMarketList {
  const table = /<table\b[\s\S]*?<\/table>/.exec(html)?.[0]
  if (!table) throw new GermanListParseError('no table on the page')
  const [head = '', body] = table.split(/<tbody\b[^>]*>/)
  if (body === undefined) throw new GermanListParseError('the table has no body')
  const headers = cells(head, 'th').map((h) => htmlToText(h).toUpperCase())
  if (
    headers.length !== HEADERS.length ||
    HEADERS.some((name, i) => !(headers[i] ?? '').startsWith(name))
  ) {
    throw new GermanListParseError(`unexpected columns: ${headers.join(' | ')}`)
  }

  const rows: MarketRow[] = []
  const skipped: SkippedRow[] = []
  for (const [i, tr] of [...body.matchAll(/<tr\b[\s\S]*?<\/tr>/g)].entries()) {
    const raw = cells(tr[0], 'td')
    if (raw.length !== HEADERS.length) {
      throw new GermanListParseError(`row ${i + 1} has ${raw.length} cells, not ${HEADERS.length}`)
    }
    const text = raw.map(htmlToText)
    const [, artistRaw = '', titleRaw = '', info = '', formatRaw = '', discs = '', label = ''] =
      text
    const genre = text[7] ?? ''
    const name = `${artistRaw || '?'}: ${titleRaw || '?'} (${formatRaw || '?'})`
    if (!artistRaw || !titleRaw || !formatRaw) {
      skipped.push({ row: name, reason: 'no artist, title or format' })
      continue
    }

    const description = fixApostrophes(unquoteCell(info))
    const { title, notes } = splitTitle(straightInches(fixApostrophes(titleRaw)))
    const artist = uninvertArtist(
      splitTitle(fixApostrophes(artistRaw)).title.replace(/^V\/A\b/i, 'Various Artists'),
    )
    const cover = coverUrl(raw[0] ?? '')
    rows.push({
      artist: recase(artist, `${description} ${title}`),
      // Only when the whole title is in capitals: "Live Wire EP" is as meant.
      title: /\p{Ll}/u.test(title) ? title : recase(title, description),
      label: fixApostrophes(label),
      format: germanFormat(
        formatRaw.replace(NOT_EXCLUSIVE_MARK, ' '),
        discCount(discs, titleRaw, description),
        notes,
      ),
      ...(description ? { description } : {}),
      ...(genre ? { genre } : {}),
      ...(cover ? { coverUrl: cover } : {}),
      ...(NOT_EXCLUSIVE_MARK.test(formatRaw) ? { notExclusive: true as const } : {}),
    })
  }
  if (rows.length === 0) throw new GermanListParseError('the table has no rows')
  return { rows, skipped }
}
