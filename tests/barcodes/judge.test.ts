import { describe, expect, it } from 'vitest'

import type { DiscogsRelease } from '../../scripts/barcodes/client.js'
import { barcodeDigits, hasValidCheckDigit } from '../../scripts/barcodes/gtin.js'
import {
  type Candidate,
  isPlausible,
  judge,
  type JudgedCandidate,
  ourDiscs,
  type Surroundings,
  twinOf,
} from '../../scripts/barcodes/judge.js'
import type { Release } from '../../scripts/types.js'

const LP_CODE = '036000291452'
const CD_CODE = '4006381333931'

const ours = (over: Partial<Release> = {}): Release => ({
  id: 'frank-black-teenager-of-the-year',
  artist: 'Frank Black',
  title: 'Teenager of the Year',
  label: 'Demon Records',
  format: '3xLP',
  category: 'exclusive',
  description: '',
  discogsMasterId: null,
  artFilename: null,
  regions: ['us', 'uk'],
  ...over,
})
const vinyl = (qty: string, ...more: string[]) => ({
  name: 'Vinyl',
  qty,
  descriptions: ['LP', 'Album', 'Record Store Day', ...more],
})
const theirs = (over: Partial<DiscogsRelease> = {}): DiscogsRelease => ({
  id: 1,
  title: 'Teenager Of The Year',
  artists: [{ name: 'Frank Black' }],
  year: 2026,
  country: 'USA & Europe',
  formats: [vinyl('3')],
  labels: [{ id: 9, name: 'Demon Records', catno: 'DEM 1' }],
  identifiers: [{ type: 'Barcode', value: '0 36000 29145 2', description: 'Printed' }],
  ...over,
})
const around = (over: Partial<Surroundings> = {}): Surroundings => ({
  seasonId: '2026-november',
  season: [],
  taken: new Map(),
  incomplete: null,
  ...over,
})
const run = (
  release: Release,
  candidates: DiscogsRelease[],
  over: Partial<Surroundings> = {},
): JudgedCandidate[] =>
  judge(
    release,
    candidates.map((r): Candidate => ({ release: r, labels: (r.labels ?? []).map((l) => l.name) })),
    around(over),
  )
const one = (release: Release, candidate: DiscogsRelease, over: Partial<Surroundings> = {}) =>
  run(release, [candidate], over)[0] as JudgedCandidate
const verdict = (c: JudgedCandidate, name: string) => c.checks.find((k) => k.name === name)?.verdict

describe('barcodes', () => {
  it('knows a right check digit from a wrong one, a short code and a long one', () => {
    for (const good of [LP_CODE, CD_CODE, '5061110805119'])
      expect(hasValidCheckDigit(good)).toBe(true)
    // The last three are published today, from the official pages.
    for (const bad of [
      '036000291453',
      '',
      '12345670',
      '08122781196',
      '65969656241',
      '6024757666500',
    ]) {
      expect(hasValidCheckDigit(bad), bad).toBe(false)
    }
  })

  it('spells one code one way', () => {
    expect(barcodeDigits('0 36000-29145 2')).toBe(LP_CODE)
    expect(barcodeDigits('0036000291452')).toBe(LP_CODE)
    expect(barcodeDigits(CD_CODE)).toBe(CD_CODE)
  })
})

describe('judge', () => {
  it('accepts a pressing that fits in every way, and says why', () => {
    const c = one(ours(), theirs())
    expect(c).toMatchObject({
      accepted: true,
      barcode: LP_CODE,
      year: 2026,
      country: 'USA & Europe',
      catalogNumber: 'DEM 1',
      url: 'https://www.discogs.com/release/1',
    })
    expect(c.checks.every((k) => k.verdict === 'yes' && k.why !== '')).toBe(true)
  })

  it.each<[string, Partial<DiscogsRelease>, string]>([
    ['another artist', { artists: [{ name: 'Black Francis' }] }, 'artist'],
    [
      'an artist with others',
      { artists: [{ name: 'Frank Black' }, { name: 'The Catholics' }] },
      'artist',
    ],
    ['another title', { title: 'Show Me Your Tears' }, 'title'],
    ['more in the title', { title: 'Teenager Of The Year Demos' }, 'title'],
    ['a volume we don’t have', { title: 'Teenager Of The Year Vol. 2' }, 'title'],
    ['another year', { year: 2025 }, 'year'],
    ['no year', { year: 0 }, 'year'],
    ['fewer discs', { formats: [vinyl('2')] }, 'format and discs'],
    [
      'a CD',
      { formats: [{ name: 'CD', qty: '3', descriptions: ['Record Store Day'] }] },
      'format and discs',
    ],
    ['a CD as well', { formats: [vinyl('3'), { name: 'CD', qty: '1' }] }, 'format and discs'],
    [
      'another size',
      { formats: [{ name: 'Vinyl', qty: '3', descriptions: ['12"', 'Record Store Day'] }] },
      'format and discs',
    ],
    [
      'no size',
      { formats: [{ name: 'Vinyl', qty: '3', descriptions: ['Record Store Day'] }] },
      'format and discs',
    ],
    ['a picture disc', { formats: [vinyl('3', 'Picture Disc')] }, 'format and discs'],
    ['another label', { labels: [{ name: '4AD' }] }, 'label'],
    ['no label', { labels: [] }, 'label'],
    ['another country', { country: 'Japan' }, 'country'],
    ['only a UK pressing of a shared record', { country: 'UK' }, 'country'],
    ['no country', { country: undefined as unknown as string }, 'country'],
    [
      'no Record Store Day tag',
      { formats: [{ name: 'Vinyl', qty: '3', descriptions: ['LP'] }] },
      'Record Store Day tag',
    ],
    ['no barcode', { identifiers: [{ type: 'Matrix / Runout', value: LP_CODE }] }, 'barcode'],
    [
      'a wrong check digit',
      { identifiers: [{ type: 'Barcode', value: '036000291453' }] },
      'barcode',
    ],
    [
      'two barcodes',
      {
        identifiers: [
          { type: 'Barcode', value: LP_CODE },
          { type: 'Barcode', value: CD_CODE },
        ],
      },
      'barcode',
    ],
  ])('only suggests one with %s', (_, over, check) => {
    const c = one(ours(), theirs(over))
    expect(c.accepted).toBe(false)
    expect(verdict(c, check)).not.toBe('yes')
    // That alone is in the way.
    expect(c.checks.filter((k) => k.verdict !== 'yes').map((k) => k.name)).toEqual([check])
  })

  it('takes one code written twice for one', () => {
    const identifiers = [
      { type: 'Barcode', value: '0 36000 29145 2', description: 'Text' },
      { type: 'Barcode', value: '0036000291452', description: 'Scanned' },
    ]
    expect(one(ours(), theirs({ identifiers })).accepted).toBe(true)
  })

  it('looks past Discogs’ ways of writing names, and past edition words', () => {
    const band = ours({ artist: 'The B-52s', title: 'Wild Planet (Deluxe Edition)' })
    const c = theirs({ artists: [{ name: 'B-52s, The' }], title: 'Wild Planet' })
    expect(one(band, c).accepted).toBe(true)
    expect(one(ours(), theirs({ artists: [{ name: 'Frank Black (2)' }] })).accepted).toBe(true)
    expect(one(ours({ label: 'Edsel / Demon' }), theirs()).accepted).toBe(true)
    const various = { artist: 'Various Artists', title: 'Jazz' }
    expect(
      one(ours(various), theirs({ artists: [{ name: 'Various' }], title: 'Jazz' })).accepted,
    ).toBe(true)
    expect(
      one(ours(various), theirs({ artists: [{ name: 'Miles Davis' }], title: 'Jazz' })).accepted,
    ).toBe(false)
  })

  it('accepts a label by its parent', () => {
    const r = theirs({ labels: [{ id: 1, name: 'Edsel' }] })
    const [c] = judge(ours(), [{ release: r, labels: ['Edsel', 'Demon Records'] }], around())
    expect(c?.accepted).toBe(true)
  })

  it('wants a UK or European pressing for a UK-only record, and a US one for the US list', () => {
    const uk = ours({ regions: ['uk'] })
    for (const country of ['UK', 'Europe', 'UK & Europe', 'Worldwide']) {
      expect(one(uk, theirs({ country })).accepted, country).toBe(true)
      if (country !== 'Worldwide')
        expect(one(ours({ regions: ['us'] }), theirs({ country })).accepted).toBe(false)
    }
    expect(one(uk, theirs({ country: 'US' })).accepted).toBe(false)
    const bare = ours()
    delete bare.regions
    expect(one(bare, theirs({ country: 'US' })).accepted).toBe(true)
  })

  // Frank Black, Prince and Tangerine Dream each have two of these.
  it('gives the LP and the CD of one title each their own', () => {
    const lp = ours()
    const cd = ours({ id: 'frank-black-teenager-of-the-year-2', format: '2xCD' })
    const both = [
      theirs(),
      theirs({
        id: 2,
        formats: [{ name: 'CD', qty: '2', descriptions: ['Album', 'Record Store Day'] }],
        identifiers: [{ type: 'Barcode', value: CD_CODE }],
      }),
    ]
    const accepted = (r: Release) =>
      run(r, both, { season: [lp, cd] })
        .filter((c) => c.accepted)
        .map((c) => [c.id, c.barcode])
    expect(accepted(lp)).toEqual([[1, LP_CODE]])
    expect(accepted(cd)).toEqual([[2, CD_CODE]])
  })

  it('accepts none of two pressings that fit, unless they share the barcode', () => {
    const other = theirs({ id: 2, identifiers: [{ type: 'Barcode', value: CD_CODE }] })
    const [a, b] = run(ours(), [theirs(), other])
    expect([a?.accepted, b?.accepted]).toEqual([false, false])
    expect(verdict(a as JudgedCandidate, 'no rival pressing')).toBe('no')
    expect(run(ours(), [theirs(), theirs({ id: 2 })]).map((c) => c.accepted)).toEqual([true, true])
    // One that merely can't be ruled out is enough.
    const vague = { ...other, country: '', year: 0 }
    expect(run(ours(), [theirs(), vague]).some((c) => c.accepted)).toBe(false)
    // One that is ruled out isn't.
    expect(
      run(ours(), [theirs(), { ...other, year: 1994 }]).filter((c) => c.accepted),
    ).toHaveLength(1)
  })

  it('accepts nothing when it may not have seen everything', () => {
    const c = one(ours(), theirs(), { incomplete: 'a request failed' })
    expect(c.accepted).toBe(false)
    expect(verdict(c, 'no rival pressing')).toBe('unknown')
  })

  it('refuses a barcode another release has, and a release it can’t tell from another', () => {
    expect(one(ours(), theirs(), { taken: new Map([[LP_CODE, 'other']]) }).accepted).toBe(false)
    // April 2025 lists "Be Here Now" twice, with the two names swapped.
    const beck = ours({
      id: 'a',
      artist: 'Beck/George Harrison',
      title: 'Be Here Now',
      format: '12" Single',
    })
    const george = ours({ ...beck, id: 'b', artist: 'George Harrison/Beck' })
    expect(twinOf(beck, [beck, george])?.id).toBe('b')
    const c = theirs({
      artists: [{ name: 'George Harrison' }, { name: 'Beck' }],
      title: 'Be Here Now',
      formats: [{ name: 'Vinyl', qty: '1', descriptions: ['12"', 'Single', 'Record Store Day'] }],
    })
    expect(one(beck, c).accepted).toBe(true)
    expect(one(beck, c, { season: [beck, george] }).accepted).toBe(false)
  })
})

describe('ourDiscs', () => {
  it.each([
    ['3xLP', 'Vinyl LP 3'],
    ['2 x LP', 'Vinyl LP 2'],
    ['2 LP', 'Vinyl LP 2'],
    ['LP Picture Disc', 'Vinyl LP 1'],
    ['LP Import', 'Vinyl LP 1'],
    ['12" EP', 'Vinyl 12" 1'],
    ['7" Vinyl', 'Vinyl 7" 1'],
    ['10" LP', 'Vinyl 10" 1'],
    ['5 x 7" Box Set', 'Vinyl 7" 5'],
    ['2xCD', 'CD null 2'],
    ['CD', 'CD null 1'],
    // How many is a guess.
    ['LP BOXSET', 'Vinyl LP null'],
  ])('%s: %s', (format, want) => {
    const d = ourDiscs(format)
    expect(`${d?.carrier} ${d?.size} ${d?.count}`).toBe(want)
  })

  it.each(['LP + 7" Single', '2xLP/3CD Box Set', '2xLP, 1x10" Vinyl', 'SACD', 'Cassette', 'Shirt'])(
    '%s is more than plain records',
    (format) => expect(ourDiscs(format)).toBeNull(),
  )
})

it('reads only search results that could be the record', () => {
  const r = ours()
  expect(isPlausible(r, 'Frank Black - Teenager Of The Year')).toBe(true)
  expect(isPlausible(r, 'Frank Black - Oddballs')).toBe(false)
  expect(isPlausible(r, 'Kylie - Teenager Of The Year')).toBe(false)
  expect(isPlausible({ artist: 'Various Artists', title: 'Jazz' }, 'Various - Jazz')).toBe(true)
})
