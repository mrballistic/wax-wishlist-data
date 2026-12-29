import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { beforeAll, describe, expect, it } from 'vitest'

import type { ParsedMarketList } from '../../scripts/markets/adapter.js'
import {
  germanFormat,
  GermanListParseError,
  parseGermanList,
  splitTitle,
  unquoteCell,
} from '../../scripts/markets/de/parse.js'
import { MarketRowSchema } from '../../scripts/types.js'
import { REPO_ROOT } from '../helpers/releases.js'

const fixture = (name: string): Promise<string> =>
  readFile(join(REPO_ROOT, 'tests/fixtures/markets', name), 'utf8')

const HEAD = [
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
]
const page = (rows: string[][], head = HEAD): string =>
  `<p>x</p><table class="t"><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead>` +
  `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
const row = (over: Partial<Record<(typeof HEAD)[number], string>> = {}): string[] =>
  HEAD.map(
    (h) =>
      over[h] ??
      { 'INTERPRET:IN': 'FALCO', TITEL: 'Rock Me Amadeus', FORMAT: '7&#8243;', INHALT: '1' }[h] ??
      '',
  )

describe('parseGermanList on the frozen pages', () => {
  let april: ParsedMarketList
  let friday: ParsedMarketList
  beforeAll(async () => {
    april = parseGermanList(await fixture('de-2026.html'))
    friday = parseGermanList(await fixture('de-2026-black-friday.html'))
  })
  const find = (list: ParsedMarketList, artist: string, title?: string) =>
    list.rows.filter((r) => r.artist === artist && (title === undefined || r.title === title))

  it('reads every row of both lists', () => {
    expect(april.rows).toHaveLength(504)
    expect(friday.rows).toHaveLength(139)
    for (const r of [...april.rows, ...friday.rows]) MarketRowSchema.parse(r)
  })

  it('flags the row marked “Not RSD exclusive” and takes the marker out of its format', () => {
    expect([...april.rows, ...friday.rows].filter((r) => r.notExclusive)).toEqual([
      expect.objectContaining({ artist: 'Pink Floyd', format: '2xCD', notExclusive: true }),
    ])
    expect([...april.skipped, ...friday.skipped]).toEqual([])
  })

  it('maps the columns', () => {
    expect(find(april, 'Falco', 'Rock Me Amadeus')).toEqual([
      {
        artist: 'Falco',
        title: 'Rock Me Amadeus',
        label: 'SME AT',
        format: '7" Gold Vinyl Single',
        description: expect.stringMatching(/^Am 29\.03\.1986 schaffte Falco .*‚American Edit‘/),
        genre: 'POP',
        coverUrl:
          'https://www.recordstoredaygermany.de/wp-content/uploads/2026/02/FALCO-7-Inch-Vinyl-RedGold206_Packshot-1.png',
      },
    ])
  })

  it('has no coverUrl for an empty COVER cell', () => {
    // Five empty cells, and one with an <img src="">.
    expect(april.rows.filter((r) => !r.coverUrl)).toHaveLength(6)
    expect(find(april, 'Brian Wilson', 'Imagination')[0]).not.toHaveProperty('coverUrl')
  })

  it('leaves no event tag, market tag or curly inch mark in titles and formats', () => {
    for (const { title, format } of [...april.rows, ...friday.rows]) {
      expect(title).not.toMatch(/\[RSD|\(RSD|\bBF\s?26|Black Friday|ex-US/i)
      expect(format).not.toMatch(/RSD|Black Friday|ex-US|\d[”″“]/i)
      expect(format).not.toMatch(/\b1x?LP|\b\d+LP|_/)
    }
  })

  it('turns capitals and surname-first names into the US list’s style', () => {
    const artists = new Set(april.rows.map((r) => r.artist))
    for (const name of [
      'The Fall',
      'Françoise Hardy',
      'Freddie McGregor',
      'The Jesus and Mary Chain',
      'Calvin Harris & Clementine Douglas',
      'XTC',
      'W.A.S.P.',
    ]) {
      expect(artists).toContain(name)
    }
  })

  it('keeps the same title in two formats as two rows', () => {
    expect(find(april, 'Bruce Kulick', 'Transformer').map((r) => r.format)).toEqual(['LP', 'CD'])
    expect(find(friday, 'Prince').map((r) => r.format)).toEqual([
      '3xLP Crystal Blue Curacao Vinyl',
      '2xCD',
    ])
  })
})

describe('parseGermanList on bad pages', () => {
  it('throws when there is no table, no body, no row, or other columns', () => {
    expect(() => parseGermanList('<p>Coming soon</p>')).toThrow(GermanListParseError)
    expect(() => parseGermanList('<table><tr><td>x</td></tr></table>')).toThrow(/no body/)
    expect(() => parseGermanList(page([]))).toThrow(/no rows/)
    expect(() => parseGermanList(page([row()], [...HEAD.slice(0, 9), 'PREIS']))).toThrow(
      /unexpected columns/,
    )
    expect(() => parseGermanList(page([row().slice(1)]))).toThrow(/row 1 has 9 cells/)
  })

  it('accepts the Black Friday headers, and reports a row with no title', () => {
    const head = HEAD.map((h) => ({ INHALT: 'INHALT\n (Anzahl)', RELEASE: 'RELEASEDATUM' })[h] ?? h)
    const { rows, skipped } = parseGermanList(page([row(), row({ TITEL: '' })], head))
    expect(rows).toHaveLength(1)
    expect(skipped).toEqual([{ row: 'FALCO: ? (7″)', reason: 'no artist, title or format' }])
  })

  it.each([
    'LP. Not RSD exclusive',
    'LP (not rsd exclusive)',
    'Not RSD exclusive – LP',
    'LP – NOT RSD EXCLUSIVE.',
  ])('reads the marker in “%s”, and gives the same format as without it', (FORMAT) => {
    const { rows } = parseGermanList(page([row({ FORMAT }), row({ FORMAT: 'LP' })]))
    expect(rows.map((r) => [r.format, r.notExclusive])).toEqual([
      ['LP', true],
      ['LP', undefined],
    ])
  })

  it.each([
    // The 2026 list says 3 for this one-disc EP; its own text says what it is.
    ['French Dogs EP', '„12” EP Black Vinyl – hand-numbered', '3', '12"'],
    ['Lied', '7&#8243; Single in klarem Vinyl', '2', '12"'],
    ['Lied EP', '', '2', '12"'],
    // Something else backs the count up.
    ['Lied EP', 'Pressed on 2 x 12&#8243;', '2', '2x12"'],
    ['Lied EP', 'Erstmals als Doppel-Vinyl', '2', '2x12"'],
    ['Lied EP (2 LP)', '', '2', '2x12"'],
    // An album whose description only mentions a single or an EP.
    ['Album', 'Includes the hit single ‘Lied’ and the ‘Live EP’', '2', '2x12"'],
    ['Album', 'Released in 1998 as a 12&#8243; single to promote it', '2', '2x12"'],
  ])('“%s”, “%s”, %s discs → %s', (TITEL, INFO, INHALT, want) => {
    const { rows } = parseGermanList(page([row({ TITEL, INFO, INHALT, FORMAT: '12&#8243;' })]))
    expect(rows[0]?.format).toBe(want)
  })

  it('ignores a cover that isn’t an https URL', () => {
    const { rows } = parseGermanList(
      page([row({ COVER: '<img src="data:image/gif;base64,AA" />' })]),
    )
    expect(rows[0]).not.toHaveProperty('coverUrl')
  })
})

describe('splitTitle', () => {
  it.each([
    ['Imagination [RSD 2026 EX]', 'Imagination', []],
    ['Danceteria (Remixes) (RSD26)', 'Danceteria (Remixes)', []],
    ['Zoom (Special Vinyl Edition) [BF26 EX]', 'Zoom (Special Vinyl Edition)', []],
    [
      'Christmas Comes Alive! (RSD Black Friday 2026 ] Exclusive 2xLP Picture Disc)',
      'Christmas Comes Alive!',
      ['2xLP Picture Disc'],
    ],
    ['At The Earl of Old Town (RSD UK / ROW Wide 2xLP)', 'At The Earl of Old Town', []],
    ['Diet Baby – RSD Exclusive 26', 'Diet Baby', []],
    ['Glass Minds – Record Store Day Exclusive', 'Glass Minds', []],
    ['Natural History (Purple RSD Edit. 2026)', 'Natural History', ['Purple']],
    ['Tusk (Colored)', 'Tusk', ['Colored']],
    ['Leisure Noise (LP colored) (RSD 2027)', 'Leisure Noise', ['LP colored']],
    ['Jumbo (50 Jahre) (War Child Titel)', 'Jumbo (50 Jahre)', []],
    ['Being Boiled (Expanded 12" Single)', 'Being Boiled (Expanded 12" Single)', []],
    ['Westbound Records Curated by RSD Vol.3', 'Westbound Records Curated by RSD Vol.3', []],
  ])('%s', (raw, title, notes) => expect(splitTitle(raw)).toEqual({ title, notes }))
})

describe('germanFormat', () => {
  it.each([
    ['LP', 1, [], 'LP'],
    ['LP', 2, [], '2xLP'],
    ['LP_', 1, [], 'LP'],
    ['1LP', 1, [], 'LP'],
    ['2 LP', 2, [], '2xLP'],
    ['4LP Black Vinyl', 5, [], '4xLP Black Vinyl'],
    ['LP + CD', 2, [], 'LP + CD'],
    ['12“', 1, [], '12"'],
    ['7″', 6, [], '6x7"'],
    ['VINYL LP', 1, [], 'LP'],
    ['VINYL 12″ EP', 1, [], '12" EP'],
    ['Album', 1, [], 'LP'],
    ['Picture LP', 1, [], 'LP Picture Disc'],
    ['col. 2LP (red marbled)', 2, [], '2xLP (red marbled)'],
    ['col. LP', 1, [], 'LP, Colored Vinyl'],
    ['col.(translucent sea blue)', 1, [], 'Vinyl (translucent sea blue)'],
    ['ex-US ONLY: 2LP on color vinyl TBC', 2, [], '2xLP Colored Vinyl'],
    ['Limited 2 x 140g 12″ Red vinyl album. RSD 2026.', 2, [], '2xLP, 140g, Red Vinyl'],
    ['Limited 1 x 40g 7″ Black vinyl single. RSD 2026.', 1, [], '7" Single, 40g, Black Vinyl'],
    ['Limited 1 x 140g 12″ colour tbc vinyl 6 track EP. RSD 2026.', 1, [], '12" EP, 140g'],
    [
      'Limited 4 x 180g 12″ Black vinyl album box. Black Friday RSD 2026.',
      4,
      [],
      '4xLP Box Set, 180g, Black Vinyl',
    ],
    ['LP', 1, ['Purple'], 'LP (Purple)'],
    ['LP', 1, ['LP + 7"'], 'LP + 7"'],
    ['LP', 2, ['PURPLE COL. 2LP'], '2xLP (Purple)'],
    ['2LP Picture Disc', 2, ['2xLP Picture Disc'], '2xLP Picture Disc'],
  ])('%s (%s) %j → %s', (raw, discs, notes, want) =>
    expect(germanFormat(raw, discs, notes)).toBe(want),
  )
})

describe('unquoteCell', () => {
  it.each([
    ['„Die Single „“Homeboy““, 1992.“', 'Die Single „Homeboy“, 1992.'],
    ['„Nur ein Satz.“', 'Nur ein Satz.'],
    ['„Homeboy“ ist eine Single', '„Homeboy“ ist eine Single'],
    ['„Pilot“ und „Homeboy“', '„Pilot“ und „Homeboy“'],
  ])('%s → %s', (raw, want) => expect(unquoteCell(raw)).toBe(want))
})
