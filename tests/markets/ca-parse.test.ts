import { describe, expect, it, vi } from 'vitest'

import type { ParseContext, ParsedMarketList } from '../../scripts/markets/adapter.js'
import { canada } from '../../scripts/markets/ca/index.js'
import { parseCards } from '../../scripts/markets/ca/page.js'
import { canadianFormat, splitTitle } from '../../scripts/markets/ca/parse.js'
import { parsePdf, parsePdfPage } from '../../scripts/markets/ca/pdf.js'
import type { MarketRow } from '../../scripts/types.js'
import { APRIL_PAGE, APRIL_PDF, FRIDAY_PAGE, FRIDAY_PDF, line } from '../helpers/canada.js'
import { makePdf } from '../helpers/pdf.js'

const more = (pdf: Buffer | null) =>
  vi.fn<ParseContext['fetchMore']>(async () => pdf && { body: pdf })
const parse = (
  page: string,
  over: { seasonId?: string; pdf?: ReturnType<typeof more>; saved?: MarketRow[] } = {},
): Promise<ParsedMarketList> =>
  canada.parse(Buffer.from(page), {
    seasonId: over.seasonId ?? '2026-april',
    saved: over.saved,
    fetchMore: over.pdf ?? more(APRIL_PDF),
  })
const friday = { seasonId: '2026-november', pdf: more(FRIDAY_PDF) }
const brief = (rows: MarketRow[]): string[] =>
  rows.map((r) => `${r.artist} | ${r.title} | ${r.format} | ${r.label}`)
const PDF_LINK = /<a class="btn[^]*?<\/a>/

describe('parseCanadianList', () => {
  it('reads April’s page, and the labels from its PDF', async () => {
    const pdf = more(APRIL_PDF)
    const { rows, skipped } = await parse(APRIL_PAGE, { pdf })
    expect(brief(rows)).toEqual([
      'Arcade Fire | Open Your Heart or Die Trying | LP | Sony Music Canada',
      // Not in the PDF, as in the real one: the label stays empty.
      'Deja Voodoo | Cemetery | LP | ',
      'Donovan Woods | Not A Greatest Hits Vol II | LP (Sea Blue Vinyl) | Meant Well',
      'Joni Mitchell | For The Roses | LP (Colour Vinyl) | Warner',
      `France Gall | Ella, elle l'a (Remix) | 12" Single (Red Vinyl) | Warner`,
      "Jeff Buckley | Live à L'Olympia | CD | Columbia/Legacy",
      "Jeff Buckley | Live à L'Olympia | 2xLP | Columbia/Legacy",
      'Judas Priest | Live In LA | LP | CMG (Sony)',
      'Lil Peep | crybaby (10 Year Anniversary RSD Edition) | LP | AWAL',
      'Peaches | No Lube So Rude | LP Picture Disc | Kill Rock Stars',
      'The Radha Krishna Temple (London) | The Radha Krishna Temple | LP | Demon Records',
      'The Rolling Stones | The Rolling Stones RSD3 Mini-Turntable | Turntable | Crosley',
    ])
    expect(rows[0]?.coverUrl).toBe(
      'https://recordstoredaycanada.ca/media/lists/record-store-day-2026/ArcadeFire-OpenYourHeart.jpg',
    )
    expect(skipped).toEqual([
      {
        row: 'Various Artists: Play On: A Raspberries Tribute (3xLP)',
        reason: 'in the PDF but not on the page',
      },
    ])
    expect(pdf.mock.calls).toEqual([
      ['https://recordstoredaycanada.ca/media/lists/record-store-day-2026/2026-RSDC-List.pdf'],
    ])
  })

  it('tells two pressings apart that only the PDF does', async () => {
    const { rows, skipped } = await parse(FRIDAY_PAGE, friday)
    expect(brief(rows)).toEqual([
      'Billy Talent | Try Honesty | 10" (Neon Green Vinyl) | Dine Alone',
      'Garolou | Garolou | LP | Return To Analog',
      'Offenbach | Coup de foudre !! | LP | Return To Analog',
      'Offenbach | Coup de foudre !! | LP Picture Disc | Return To Analog',
      'Carly Rae Jepsen | Day and Night (Continued) | 2xLP | School Boy',
      'Frankie Goes To Hollywood | Relax: The Complete Story | 2xLP | Universal',
      'The Beatles | Rubber Soul | LP | Capitol/UMe',
    ])
    expect(skipped).toEqual([])
  })

  it('never takes a description, even from a page that has one', async () => {
    const page = FRIDAY_PAGE.replace(
      '<span class="release-card__format">',
      '<span class="release-card__description">Their words</span>$&',
    )
    expect(JSON.stringify(await parse(page, friday))).not.toMatch(/Their words|description/)
  })

  it('leaves the PDF alone while the page shows the saved records', async () => {
    const { rows: saved } = await parse(FRIDAY_PAGE, friday)
    const pdf = more(null)
    expect((await parse(FRIDAY_PAGE, { ...friday, pdf, saved })).rows).toEqual(saved)
    expect(pdf).not.toHaveBeenCalled()

    // A changed record, or a label still missing, is a reason to look again.
    const changed = FRIDAY_PAGE.replace('Rubber Soul<', 'Rubber Soul (Mono)<')
    await expect(parse(changed, { ...friday, pdf, saved })).rejects.toThrow(/was not found/)
    const again = more(FRIDAY_PDF)
    const blank = saved.map((r, i) => (i === 0 ? { ...r, label: '' } : r))
    expect((await parse(FRIDAY_PAGE, { ...friday, pdf: again, saved: blank })).rows).toEqual(saved)
    expect(again).toHaveBeenCalledTimes(1)
  })

  it('goes without labels while the page links no PDF, but not once it had them', async () => {
    const page = FRIDAY_PAGE.replace(PDF_LINK, '')
    const { rows } = await parse(page, friday)
    expect(rows).toHaveLength(7)
    expect(rows.every((r) => r.label === '')).toBe(true)
    const { rows: saved } = await parse(FRIDAY_PAGE, friday)
    const changed = page.replace('Rubber Soul<', 'Rubber Soul (Mono)<')
    await expect(parse(changed, { ...friday, saved })).rejects.toThrow(/no longer links its PDF/)
  })

  describe('the PDF link', () => {
    const REAL = '"https://recordstoredaycanada.ca/black-friday/2026/list.pdf"'
    const linked = async (href: string) => {
      const pdf = more(FRIDAY_PDF)
      const page = FRIDAY_PAGE.replace(REAL, () => href)
      expect(page).not.toBe(FRIDAY_PAGE)
      const { rows } = await parse(page, { ...friday, pdf })
      return { labels: rows.filter((r) => r.label !== '').length, asked: pdf.mock.calls }
    }

    it.each([
      ['"/black-friday/2026/list.pdf"', '/black-friday/2026/list.pdf'],
      ['"2026/list.pdf"', '/black-friday/2026/list.pdf'],
      ['"//recordstoredaycanada.ca/list.PDF"', '/list.PDF'],
      ["'/list.pdf?v=2&amp;x=1#page=1'", '/list.pdf?v=2&x=1'],
      ['"http://recordstoredaycanada.ca/list.pdf"', '/list.pdf'],
      ['"/download/42"', '/download/42'],
    ])('accepts %s', async (href, path) => {
      const { labels, asked } = await linked(href)
      expect(labels).toBe(7)
      expect(asked).toEqual([[`https://recordstoredaycanada.ca${path}`]])
    })

    it('accepts a www link', async () => {
      const { asked } = await linked('"https://www.recordstoredaycanada.ca/list.pdf"')
      expect(asked).toEqual([['https://www.recordstoredaycanada.ca/list.pdf']])
    })

    it.each([
      ['another site’s', '"https://files.test/list.pdf"'],
      ['one with a login', '"https://a:b@recordstoredaycanada.ca/list.pdf"'],
      ['one with a port', '"https://recordstoredaycanada.ca:8080/list.pdf"'],
      ['a script', '"javascript:open(\'list.pdf\')"'],
      ['one with a space', '"/black friday/list.pdf"'],
      ['one with a line break', '"/black-friday/\n2026/list.pdf"'],
      ['one with an encoded line break', '"/black-friday/&#10;2026/list.pdf"'],
      ['no address', '""'],
    ])('stops at %s', async (_, href) => {
      await expect(linked(href)).rejects.toThrow(/PDF link that can’t be used/)
    })

    it('stops at a PDF that isn’t in a link it knows', async () => {
      const page = FRIDAY_PAGE.replace(PDF_LINK, '<button data-file="/list.pdf">Download</button>')
      await expect(parse(page, friday)).rejects.toThrow(/PDF link that can’t be used/)
    })

    it('takes the list’s PDF, not the press kit’s', async () => {
      const pdf = more(FRIDAY_PDF)
      const kit = '<a href="/press.pdf">Press kit (PDF)</a>'
      await parse(FRIDAY_PAGE.replace('<main id="main">', `$&${kit}`), { ...friday, pdf })
      expect(pdf.mock.calls).toEqual([[REAL.slice(1, -1)]])
    })
  })

  it('pairs a CD with the CD’s row, whatever order the PDF has', async () => {
    const row = (y: number, label: string, format: string) =>
      line(y, 'Jeff Buckley', "Live à L'Olympia", label, format)
    const others = APRIL_PAGE.replace('Showing 12', 'Showing 2').replace(
      /<li class="[^]*?<\/li>/g,
      (li) => (li.includes('jeff-buckley') ? li : ''),
    )
    const pdf = (rows: ReturnType<typeof row>[]) =>
      more(makePdf([[...line(400, 'ARTIST', 'TITLE', 'LABEL', 'FORMAT'), ...rows.flat()]]))
    const want = ['CD | on CD', '2xLP | on vinyl']
    for (const rows of [
      [row(380, 'on CD', '1CD'), row(360, 'on vinyl', '2LP')],
      [row(380, 'on vinyl', '2LP'), row(360, 'on CD', '1CD')],
    ]) {
      const parsed = await parse(others, { pdf: pdf(rows) })
      expect(parsed.rows.map((r) => `${r.format} | ${r.label}`)).toEqual(want)
    }
  })

  it('needs 80% of the page’s records in the PDF', async () => {
    const names = [...FRIDAY_PAGE.matchAll(/<li class="[^]*?<\/li>/g)].map(([li]) => li)
    // Ten records, of which the PDF has as many as asked for.
    const card = (i: number): string => String(names[1]).replaceAll('Garolou<', `Garolou ${i}<`)
    const page = FRIDAY_PAGE.replace(
      /<ul class="release-grid">[^]*<\/ul>/,
      () => `<ul>${Array.from({ length: 10 }, (_, i) => card(i)).join('')}</ul>`,
    ).replace('Showing 7', 'Showing 10')
    const pdf = (n: number) =>
      more(
        makePdf([
          [
            ...line(400, 'ARTIST', 'TITLE', 'LABEL', 'FORMAT'),
            ...Array.from({ length: n }, (_, i) =>
              line(380 - i * 20, `Garolou ${i}`, `Garolou ${i}`, 'Label', 'LP'),
            ).flat(),
          ],
        ]),
      )
    const { rows } = await parse(page, { ...friday, pdf: pdf(8) })
    expect(rows.filter((r) => r.label === 'Label')).toHaveLength(8)
    await expect(parse(page, { ...friday, pdf: pdf(7) })).rejects.toThrow(/only 7 of the page’s 10/)
  })

  it.each<[string, string, RegExp]>([
    ['another event’s address', FRIDAY_PAGE, /expected the page .*record-store-day\/2026, but/],
    ['no address', APRIL_PAGE.replace(/<link rel="canonical".*>/, ''), /this one is unnamed/],
    ['no count', APRIL_PAGE.replace('Showing 12', 'Here are'), /no longer says how many/],
    ['fewer cards than it says', APRIL_PAGE.replace('Showing 12', 'Showing 282'), /says 282 .*12/],
    [
      'renamed cards',
      APRIL_PAGE.replaceAll('class="release-card"', 'class="card"'),
      /says 12 releases, but 0/,
    ],
    [
      'renamed titles',
      APRIL_PAGE.replaceAll('release-card__title', 'card-title'),
      /has no artist or title/,
    ],
    [
      'renamed formats',
      APRIL_PAGE.replaceAll('release-card__format', 'kind'),
      /no record .* has a format/,
    ],
  ])('stops on a page with %s', async (_, page, why) => {
    const pdf = more(APRIL_PDF)
    await expect(parse(page, { pdf })).rejects.toThrow(why)
    expect(pdf).not.toHaveBeenCalled()
  })

  it('stops on a PDF that is another list’s, or not a list', async () => {
    await expect(parse(APRIL_PAGE, { pdf: more(FRIDAY_PDF) })).rejects.toThrow(
      /only 0 of the page’s 12 records are in its PDF/,
    )
    const letter = makePdf([line(400, 'Dear stores')])
    await expect(parse(APRIL_PAGE, { pdf: more(letter) })).rejects.toThrow(/no ARTIST\/TITLE/)
    const empty = makePdf([line(400, 'ARTIST', 'TITLE', 'LABEL', 'FORMAT')])
    await expect(parsePdf(empty)).rejects.toThrow(/no rows/)
  })
})

describe('parsePdfPage', () => {
  it('joins wrapped cells and split words, and allows for an accent’s own height', () => {
    const items = [
      ...line(300, 'ARTIST', 'TITLE', 'LABEL', 'FORMAT'),
      ...line(290.5, 'Captian Beefheart', 'Lick My Decals Off, Baby', 'Rhino', '2 x LP'),
      ...line(280.5, '', '(Deluxe Edition)', '', ''),
      ...line(270.3, 'Jeff', '', 'Columbia/Legacy', '2LP'),
      { s: 'Buckley', x: 74.7, y: 270.3 },
      ...line(268.1, '', 'Live', '', ''),
      { s: 'à', x: 255.9, y: 268.1 },
    ].sort((a, b) => a.x - b.x)
    expect(parsePdfPage(items, null).rows).toEqual([
      {
        artist: 'Captian Beefheart',
        title: 'Lick My Decals Off, Baby (Deluxe Edition)',
        label: 'Rhino',
        format: '2 x LP',
      },
      { artist: 'Jeff Buckley', title: 'Live à', label: 'Columbia/Legacy', format: '2LP' },
    ])
  })
})

describe('splitTitle and canadianFormat', () => {
  it.each<[string, string, string, string]>([
    ['Journal intime (Rainbow Vinyl) [RSD 2026]', '2xLP', 'Journal intime', '2xLP (Rainbow Vinyl)'],
    ['Tusk (PURPLE / CRYSTAL CLEAR VINYL)', 'LP', 'Tusk', 'LP (Purple / Crystal Clear Vinyl)'],
    ['ON TOUR (Limited Numbered LP)', 'LP', 'ON TOUR', 'LP (Limited Numbered)'],
    ['The New Sounds (Mono 10")', '10"', 'The New Sounds (Mono 10")', '10"'],
    ['EV3 (REMASTERED, EXPANDED)', 'LP', 'EV3 (REMASTERED, EXPANDED)', 'LP'],
    ['(Vinyl)', 'Box set', '(Vinyl)', 'Box Set'],
    ['Mini-Turntable', 'Tuntable', 'Mini-Turntable', 'Turntable'],
  ])('%s, %s', (printed, format, title, want) => {
    const split = splitTitle(printed)
    expect(split.title).toBe(title)
    expect(canadianFormat(format, split.notes)).toBe(want)
  })
})

it.each(['/none.svg', 'https://x.test/a b.jpg', 'https://x.test/a\n.jpg'])(
  'leaves out a cover at %j, which isn’t a web address',
  (src) => {
    const page = FRIDAY_PAGE.replace(/src="https:[^"]*BillyTalent.jpg"/, () => `src="${src}"`)
    expect(parseCards(page)[0]).not.toHaveProperty('coverUrl')
  },
)
