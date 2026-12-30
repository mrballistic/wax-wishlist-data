/**
 * Text helpers shared by market adapters: country lists print artists in
 * capitals, surname first, and with typographic quotes standing in for
 * apostrophes and inch marks.
 */

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/** Numeric entities and the handful of named ones WordPress emits. */
export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&([a-z]+);/g, (m, n: string) => NAMED[n] ?? m)
}

/** An HTML fragment as one line of plain text. */
export function htmlToText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

/** `12″`, `12“`, `7Inch`, `7-inch` → `12"`, `7"`. A quoted number (`„90“`) is left alone. */
export function straightInches(s: string): string {
  return s
    .replace(/(\d)\s?[”″]/g, '$1"')
    .replace(/(?<![„\d])(7|10|12)\s?[“„]/g, '$1"')
    .replace(/(\d)[\s-]?inch\b/gi, '$1"')
}

/**
 * WordPress's German typography turns apostrophes into quotation marks:
 * `Changin‘`, `’n‘`, `Tell ‚Em`. Turn those back into apostrophes, and leave
 * a properly paired `‚…‘` alone.
 */
export function fixApostrophes(s: string): string {
  const paired = new Set<number>()
  for (const m of s.matchAll(/(?<![\p{L}\d])‚(?=\S)[^‚‘]*[^\s‚‘]‘(?![\p{L}\d])/gu)) {
    paired.add(m.index)
    paired.add(m.index + m[0].length - 1)
  }
  return s.replace(/[‚‘]/g, (c, i: number) => {
    if (paired.has(i)) return c
    // A low quote with a space after it is somebody's comma.
    if (c === '‚' && !/\S/.test(s[i + 1] ?? '')) return ','
    return '’'
  })
}

/** Bands whose own name is a comma list, so it isn't "Surname, First". */
const COMMA_NAMES = [
  /^earth,\s*wind\b/i,
  /^crosby,\s*stills\b/i,
  /^emerson,\s*lake\b/i,
  /^blood,\s*sweat\b/i,
  /^peter,\s*paul\b/i,
]

function uninvertOne(name: string): string {
  const m = /^([^,]*[^,\s]),\s*([^,]+)$/.exec(name)
  // "10,000 Maniacs" has a comma too; "Mad X , Tara Lew" is a list of names.
  if (!m || /\d,\d/.test(name)) return name
  const [, last, first] = m as unknown as [string, string, string]
  return /\b(?:various|crew|band|orchestra|boys|cast)\b/i.test(first)
    ? name
    : `${first.trim()} ${last.trim()}`
}

/**
 * "FALL, THE" → "THE FALL"; "BLAKEY, ART & JAZZ MESSENGERS, THE" → "ART
 * BLAKEY & THE JAZZ MESSENGERS". Each name between `/`, `&`, `+`, "and" or
 * "with" is turned round on its own; anything in brackets is left as it is.
 * A lone final ", THE" belongs to the whole name ("JESUS AND MARY CHAIN, THE").
 */
export function uninvertArtist(artist: string): string {
  if (COMMA_NAMES.some((re) => re.test(artist))) return artist
  const paren = artist.search(/[([]/)
  const names = paren < 0 ? artist : artist.slice(0, paren)
  const rest = paren < 0 ? '' : artist.slice(paren)
  const whole = /^([^,/]+?),\s*(the)$/i.exec(names.trim())
  if (whole) return `${whole[2]} ${whole[1]}${rest ? ` ${rest}` : ''}`
  const turned = names
    .trim()
    // A slash inside a word is part of a name: "AC/DC", "HUNTR/X".
    .split(
      /(\s*[&+]\s*|\s+\/\s*|\s*\/\s+|(?<=[^\s/]{3})\/(?=[^\s/]{3})|\s+(?:and|with|feat\.?|ft\.?)\s+)/i,
    )
    .map((part, i) => (i % 2 === 0 ? uninvertOne(part) : ` ${part.trim()} `))
    .join('')
  return `${turned}${rest ? ` ${rest}` : ''}`.replace(/\s+/g, ' ').trim()
}

/** Written in capitals even in running text. */
const ACRONYMS = new Set(
  'BBC CD CMAT DJ DVD EP II III IV JID LP MC MTV NPR NYC OMD ORF OST RTÉ RZA SBB SXSW TV UB UK US USA VI VII VIII WDR XTC XX XXX'.split(
    ' ',
  ),
)
const ABBREVIATIONS = new Set(['DR', 'JR', 'MR', 'MRS', 'PT', 'ST', 'VOL', 'VS'])
const SMALL = new Set('a and at by for from in of on or the to und with'.split(' '))

const isCaps = (w: string): boolean => /\p{Lu}/u.test(w) && !/\p{Ll}/u.test(w)
const capitalise = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
const WORD = /[\p{L}\p{M}\d]+(?:[.'’][\p{L}\p{M}\d]+)*\.?/gu

/**
 * Rewrite words in capitals the way the US list prints names ("SOFT CELL" →
 * "Soft Cell"). `context` is text about the same record, usually its
 * description: a spelling found there wins, so "XTC" keeps its capitals and
 * "MCGREGOR" becomes "McGregor". Words that already have lower case are kept.
 */
export function recase(text: string, context = ''): string {
  const seen = new Map<string, string[]>()
  const words = [...context.matchAll(WORD)].map(([w]) => w.replace(/\.$/, ''))
  const shouted = (w: string | undefined): boolean =>
    w !== undefined && isCaps(w) && [...w].length > 1
  for (const [i, word] of words.entries()) {
    // A run of capitals is the same shouting again, not a spelling.
    if (shouted(word) && (shouted(words[i - 1]) || shouted(words[i + 1]))) continue
    const key = word.toLowerCase()
    seen.set(key, [...(seen.get(key) ?? []), word])
  }
  const lower = (context.match(/\p{Ll}/gu) ?? []).length
  const upper = (context.match(/\p{Lu}/gu) ?? []).length
  const mixed = lower > upper

  // Capitals in the context back up a one-word name ("KATSEYE"), not a longer one.
  const single = [...text.matchAll(WORD)].filter(([w]) => shouted(w)).length === 1

  return text.replace(WORD, (match, offset: number) => {
    const dot = match.endsWith('.') ? '.' : ''
    const word = dot ? match.slice(0, -1) : match
    if (!isCaps(word) || [...word].length < 2) return match
    // Initials: "W.A.S.P.", "U.L.U.".
    if (/^(?:\p{L}\.)+\p{L}$/u.test(word)) return match
    const key = word.toLowerCase()
    if (key === 'ft' || (key === 'feat' && dot)) return key + dot
    // Small mid-name, but "Ian Dury & The Blockheads", "Tom Rapp: The Man".
    if (SMALL.has(key)) {
      return (/[\p{L}\d][’']?\s+$/u.test(text.slice(0, offset)) ? key : capitalise(key)) + dot
    }

    const forms = seen.get(key) ?? []
    const written = forms.find((f) => !isCaps(f) && /^\P{Ll}/u.test(f))
    if (written) return written + dot
    if (ACRONYMS.has(word)) return match
    if (forms.some((f) => !isCaps(f))) return capitalise(word) + dot
    if (mixed && single && forms.length > 0) return match
    if (ABBREVIATIONS.has(word)) return capitalise(word) + dot
    if (/^\d+(?:ST|ND|RD|TH)$/.test(word)) return word.toLowerCase()
    if (/\d/.test(word) || !/[AEIOUYÄÖÜ]/.test(word.normalize('NFC'))) return match
    // "O'CONNOR" → "O'Connor", but "BROWN'S" → "Brown's".
    const irish = /^(O['’])(\p{L}{3,})$/u.exec(word)
    return (irish ? `O${word.charAt(1)}${capitalise(irish[2] as string)}` : capitalise(word)) + dot
  })
}

/** An https address with no space or line break in it (the URL parser would drop those). */
export const isWebAddress = (s: string): boolean =>
  s.startsWith('https://') && !/[\s\p{Cc}]/u.test(s) && URL.canParse(s)
