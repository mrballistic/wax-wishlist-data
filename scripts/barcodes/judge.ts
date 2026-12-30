import { slugify } from '../extract/finalize.js'
import type { Release } from '../types.js'
import { compareNumbers } from '../uk/numbers.js'

import type { DiscogsRelease } from './client.js'
import { barcodeDigits, hasValidCheckDigit } from './gtin.js'

/** `unknown`: nothing against it, but not shown either. Only all `yes` is accepted. */
export type Verdict = 'yes' | 'no' | 'unknown'
export interface Check {
  name: string
  verdict: Verdict
  why: string
}

export interface Candidate {
  release: DiscogsRelease
  /** Its labels' names and their parents'. */
  labels: string[]
}

export interface JudgedCandidate {
  id: number
  url: string
  title: string
  artist: string
  year: number | null
  country: string
  format: string
  label: string
  catalogNumber: string
  /** The one barcode it lists; null when it has none, or several that differ. */
  barcode: string | null
  checks: Check[]
  accepted: boolean
}

const words = (s: string): string[] =>
  slugify(s.replace(/&/g, ' and ').replace(/\bRSD\b/g, ' '))
    .split('-')
    .filter((w) => w !== '')
const FILLER = new Set(['the', 'a', 'an', 'and', 'with', 'feat', 'featuring', 'ft', 'presents'])
/** Words that say which edition it is, which one of the two may leave out. */
const EDITION = new Set(
  'deluxe edition expanded remaster remastered anniversary special limited numbered collectors version vinyl ep lp single'.split(
    ' ',
  ),
)
const sameWords = (a: string[], b: string[]): boolean => {
  const [x, y] = [new Set(a), new Set(b)]
  return x.size > 0 && x.size === y.size && [...x].every((w) => y.has(w))
}
const within = (a: string[], b: string[]): boolean => a.length > 0 && a.every((w) => b.includes(w))

/** "Prince (2)" is Discogs' second Prince; "Cars, The" is The Cars. */
const discogsName = (s: string): string =>
  s
    .replace(/\s*\(\d+\)$/, '')
    .replace(/^(.*),\s*the$/i, 'The $1')
    .trim()

export const artistOf = (r: DiscogsRelease): string =>
  (r.artists ?? []).map((a) => discogsName(a.anv || a.name)).join(', ')

function checkArtist(ours: string, r: DiscogsRelease): Check {
  const name = 'artist'
  const theirs = artistOf(r)
  const key = (s: string): string[] => words(s).filter((w) => !FILLER.has(w))
  const various = /^various\b/i
  if (various.test(ours) || various.test(theirs)) {
    const both = various.test(ours) && various.test(theirs)
    return { name, verdict: both ? 'yes' : 'no', why: `“${ours}” / “${theirs}”` }
  }
  const [a, b] = [key(ours), key(theirs)]
  if (sameWords(a, b)) return { name, verdict: 'yes', why: `both are ${theirs}` }
  const part = within(a, b) || within(b, a)
  return { name, verdict: part ? 'unknown' : 'no', why: `“${ours}” / “${theirs}”` }
}

function checkTitle(ours: string, r: DiscogsRelease): Check {
  const name = 'title'
  const why = `“${ours}” / “${r.title}”`
  if (compareNumbers(ours, r.title) !== 'same') {
    return { name, verdict: 'no', why: `${why}: another volume or part, or it doesn’t say` }
  }
  const key = (s: string): string[] =>
    words(s).filter((w) => !FILLER.has(w) && !EDITION.has(w) && !/^\d+(?:st|nd|rd|th)$/.test(w))
  const [a, b] = [key(ours), key(r.title)]
  // A title of nothing but such words ("L.P.") is compared as it stands.
  if (a.length === 0 || b.length === 0) {
    return { name, verdict: sameWords(words(ours), words(r.title)) ? 'yes' : 'no', why }
  }
  if (sameWords(a, b)) return { name, verdict: 'yes', why }
  return { name, verdict: within(a, b) || within(b, a) ? 'unknown' : 'no', why }
}

interface Discs {
  carrier: 'Vinyl' | 'CD'
  size: 'LP' | '12"' | '10"' | '7"' | null
  /** Null when the list doesn't say, as for a box set. */
  count: number | null
}

/** What our list's format says; null for anything but plain records or CDs. */
export function ourDiscs(format: string): Discs | null {
  const f = format.replace(/[”″]/g, '"').trim()
  // "LP + 7" Single", "2xLP/3CD": two kinds of disc.
  if (/[+,]|\/\s*\d*\s*(?:CD|LP|7|10|12)/i.test(f)) return null
  const count = Number(/^(\d+)\s*x\s*|^(\d)\s+(?=LP|CD)/i.exec(f)?.slice(1).find(Boolean) ?? 1)
  const box = /box\s?set/i.test(f) && !/^\d+\s*x/i.test(f)
  const n = box ? null : count
  if (/\bCDs?\b|xCD/i.test(f) && !/SACD/i.test(f)) return { carrier: 'CD', size: null, count: n }
  const inches = /(?:^|x\s*|\s)(7|10|12)"/i.exec(f)?.[1]
  if (inches) return { carrier: 'Vinyl', size: `${inches}"` as Discs['size'], count: n }
  if (/LP\b/i.test(f)) return { carrier: 'Vinyl', size: 'LP', count: n }
  return null
}

const formatText = (r: DiscogsRelease): string =>
  (r.formats ?? [])
    .map((f) =>
      [`${f.qty ?? '1'}x${f.name}`, ...(f.descriptions ?? []), f.text ?? '']
        .filter(Boolean)
        .join(', '),
    )
    .join(' + ')

function checkFormat(ours: string, r: DiscogsRelease): Check {
  const name = 'format and discs'
  const why = `${ours} / ${formatText(r) || 'none given'}`
  const want = ourDiscs(ours)
  if (!want) return { name, verdict: 'unknown', why: `${why}: ours isn’t a plain record or CD` }
  // "Box Set" and "All Media" are containers, not discs.
  const discs = (r.formats ?? []).filter((f) => !/^(?:box set|all media)$/i.test(f.name))
  if (discs.length === 0) return { name, verdict: 'unknown', why }
  if (discs.some((f) => f.name !== want.carrier)) return { name, verdict: 'no', why }
  const sizes = discs.map((f) =>
    (f.descriptions ?? []).filter((d) => /^(?:LP|7"|10"|12")$/.test(d)),
  )
  if (want.size && sizes.some((s) => s.length > 0 && !s.includes(want.size as string))) {
    return { name, verdict: 'no', why }
  }
  if (want.size && sizes.some((s) => s.length === 0)) return { name, verdict: 'unknown', why }
  const count = discs.reduce((n, f) => n + Number(f.qty ?? NaN), 0)
  if (want.count === null || Number.isNaN(count)) {
    return { name, verdict: 'unknown', why: `${why}: the number of discs isn’t given` }
  }
  if (count !== want.count) return { name, verdict: 'no', why }
  const picture = (s: string): boolean => /picture disc|zoetrope/i.test(s)
  if (picture(ours) !== picture(formatText(r))) {
    return { name, verdict: 'unknown', why: `${why}: only one is called a picture disc` }
  }
  return { name, verdict: 'yes', why }
}

const LABEL_FILLER = new Set(
  'records record recordings recording music ltd llc inc limited company co group label the entertainment uk us'.split(
    ' ',
  ),
)

function checkLabel(ours: string, candidate: Candidate): Check {
  const name = 'label'
  const why = `${ours} / ${candidate.labels.join(', ') || 'none given'}`
  const key = (s: string): string[] => {
    const all = words(discogsName(s))
    const own = all.filter((w) => !LABEL_FILLER.has(w))
    return own.length > 0 ? own : all
  }
  // "Capitol/UMe", "Legendary | Hitmaker": any of them.
  const mine = ours
    .split(/[/|,]/)
    .map(key)
    .filter((k) => k.length > 0)
  if (/^unknown$/i.test(ours) || candidate.labels.length === 0)
    return { name, verdict: 'unknown', why }
  const fits = candidate.labels.some((l) => mine.some((m) => sameWords(m, key(l))))
  return { name, verdict: fits ? 'yes' : 'unknown', why }
}

/** Whole-region names count as the country they include. */
const COVERS: Record<'us' | 'uk', RegExp> = {
  us: /\b(?:US|USA|Worldwide|North America)\b/,
  uk: /\b(?:UK|Europe|Worldwide)\b/,
}

function checkCountry(regions: string[] | undefined, r: DiscogsRelease): Check {
  const name = 'country'
  // A record on both lists carries the US barcode, as the official US page would give.
  const list = regions && !regions.includes('us') ? 'uk' : 'us'
  const country = r.country ?? ''
  const why = `${list.toUpperCase()} list / ${country || 'none given'}`
  if (country === '') return { name, verdict: 'unknown', why }
  return { name, verdict: COVERS[list].test(country) ? 'yes' : 'no', why }
}

/** Every barcode it lists, in one spelling each. */
export const barcodesOf = (r: DiscogsRelease): string[] => [
  ...new Set(
    (r.identifiers ?? [])
      .filter((i) => i.type === 'Barcode')
      .map((i) => barcodeDigits(i.value))
      .filter((d) => d !== ''),
  ),
]

function checkBarcode(r: DiscogsRelease): Check {
  const name = 'barcode'
  const all = barcodesOf(r)
  if (all.length === 0) return { name, verdict: 'no', why: 'it lists none' }
  if (all.length > 1) return { name, verdict: 'no', why: `it lists several: ${all.join(', ')}` }
  const [only = ''] = all
  return hasValidCheckDigit(only)
    ? { name, verdict: 'yes', why: `${only}, and its check digit is right` }
    : { name, verdict: 'no', why: `${only} isn’t a complete barcode, or its check digit is wrong` }
}

/** What has to fit besides the barcode itself. */
function checkIdentity(ours: Release, seasonId: string, candidate: Candidate): Check[] {
  const { release: r } = candidate
  const year = Number(seasonId.slice(0, 4))
  const tagged = (r.formats ?? []).some((f) => f.descriptions?.includes('Record Store Day'))
  return [
    checkArtist(ours.artist, r),
    checkTitle(ours.title, r),
    {
      name: 'year',
      verdict: !r.year ? 'unknown' : r.year === year ? 'yes' : 'no',
      why: `${year} / ${r.year || 'none given'}`,
    },
    checkFormat(ours.format, r),
    checkLabel(ours.label, candidate),
    checkCountry(ours.regions, r),
    {
      name: 'Record Store Day tag',
      verdict: tagged ? 'yes' : 'unknown',
      why: tagged ? 'it has it' : 'it doesn’t have it',
    },
  ]
}

export interface Surroundings {
  seasonId: string
  /** The season's other releases. */
  season: Release[]
  /** Barcode → a release of ours, in any season, that has it already. */
  taken: ReadonlyMap<string, string>
  /** Why the candidates may not be all there are; null when they are. */
  incomplete: string | null
}

/** Another release of ours that these checks couldn't tell from this one. */
export function twinOf(ours: Release, season: Release[]): Release | undefined {
  const key = (r: Release): string => {
    const discs = ourDiscs(r.format)
    return JSON.stringify([
      words(r.artist)
        .filter((w) => !FILLER.has(w))
        .sort(),
      words(r.title).sort(),
      discs ?? r.format,
    ])
  }
  return season.find((r) => r.id !== ours.id && key(r) === key(ours))
}

/**
 * Judge every candidate for one release. One is accepted only when every check
 * says yes, and then only if there is no reason to think another pressing or
 * another release of ours fits the same description.
 */
export function judge(
  ours: Release,
  candidates: Candidate[],
  { seasonId, season, taken, incomplete }: Surroundings,
): JudgedCandidate[] {
  const looked = candidates.map((candidate) => {
    const identity = checkIdentity(ours, seasonId, candidate)
    return { candidate, identity, barcodes: barcodesOf(candidate.release) }
  })
  const twin = twinOf(ours, season)
  const judged = looked.map(({ candidate, identity, barcodes }): JudgedCandidate => {
    const { release: r } = candidate
    const checks = [...identity, checkBarcode(r)]
    // Not only pressings that fit in full: one that merely can't be ruled out is a rival.
    const rivals = looked.filter(
      (o) =>
        o.candidate.release.id !== r.id &&
        o.identity.every((c) => c.verdict !== 'no') &&
        o.barcodes.some((b) => !barcodes.includes(b)),
    )
    checks.push({
      name: 'no rival pressing',
      verdict: rivals.length > 0 ? 'no' : incomplete ? 'unknown' : 'yes',
      why:
        rivals.length > 0
          ? `${rivals.map((o) => `release ${o.candidate.release.id} (${o.barcodes.join(', ')})`).join('; ')} may fit too`
          : (incomplete ?? 'no other pressing with another barcode fits'),
    })
    const owner = barcodes.map((b) => taken.get(b)).find((id) => id !== undefined)
    checks.push({
      name: 'ours alone',
      verdict: owner || twin ? 'no' : 'yes',
      why: owner
        ? `the barcode is already on ${owner}`
        : twin
          ? `${twin.id} has the same artist, title and format`
          : 'no other release here has it or looks the same',
    })
    return {
      id: r.id,
      url: `https://www.discogs.com/release/${r.id}`,
      title: r.title,
      artist: artistOf(r),
      year: r.year || null,
      country: r.country ?? '',
      format: formatText(r),
      label: (r.labels ?? []).map((l) => l.name).join(' / '),
      catalogNumber: [...new Set((r.labels ?? []).map((l) => l.catno ?? '').filter(Boolean))].join(
        ' / ',
      ),
      barcode: barcodes.length === 1 ? (barcodes[0] ?? null) : null,
      checks,
      accepted: checks.every((c) => c.verdict === 'yes'),
    }
  })
  const against = (c: JudgedCandidate): number =>
    c.checks.reduce(
      (n, { verdict }) => n + (verdict === 'no' ? 10 : verdict === 'unknown' ? 1 : 0),
      0,
    )
  return judged.sort((a, b) => against(a) - against(b))
}

/** Whether a search result is worth a full look: some of the artist's and the title's words. */
export function isPlausible(ours: Pick<Release, 'artist' | 'title'>, hitTitle: string): boolean {
  const hit = words(hitTitle)
  const key = (s: string): string[] => {
    const own = words(s).filter((w) => !FILLER.has(w) && !EDITION.has(w))
    return own.length > 0 ? own : words(s)
  }
  const [artist, title] = [key(ours.artist), key(ours.title)]
  const shares = (k: string[]): boolean => k.filter((w) => hit.includes(w)).length >= k.length / 2
  return shares(title) && (/^various\b/i.test(ours.artist) || artist.some((w) => hit.includes(w)))
}
