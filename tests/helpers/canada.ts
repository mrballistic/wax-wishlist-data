import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { makePdf, type PlacedText } from './pdf.js'
import { REPO_ROOT } from './releases.js'

const fixture = (name: string): string =>
  readFileSync(join(REPO_ROOT, 'tests/fixtures/markets', name), 'utf8')

export const APRIL_URL = 'https://recordstoredaycanada.ca/record-store-day/2026'
export const FRIDAY_URL = 'https://recordstoredaycanada.ca/black-friday/2026'
export const APRIL_PAGE = fixture('ca-2026-trimmed.html')
export const FRIDAY_PAGE = fixture('ca-2026-black-friday-trimmed.html')

/** Cells across a row at height `y`; the columns are where April's PDF has them. */
export const line = (y: number, ...cells: string[]): PlacedText[] =>
  cells.flatMap((s, i) => (s ? [{ s, x: [57.7, 236.9, 526.8, 631.2][i] as number, y }] : []))

const HEAD = ['ARTIST', 'TITLE', 'LABEL', 'FORMAT']

/** The PDF rows of the trimmed April page, laid out as the real PDF is (LibreOffice). */
export const APRIL_PDF = makePdf([
  [
    ...line(422.7, ...HEAD),
    ...line(410.7, 'Arcade Fire', 'Open Your Heart or Die Trying', 'Sony Music Canada', '1LP'),
    ...line(
      398,
      'Donovan Woods',
      'Not A Greatest Hits Vol II (Sea Blue Vinyl)',
      'Meant Well',
      'LP',
    ),
    ...line(385.2, 'Joni Mitchell', 'For The Roses (Colour Vinyl) [RSD 2026]', 'Warner', '1LP'),
    ...line(372.4, 'France Gall', `Ella, elle l'a (Remix) [12" Single Red Vinyl] (RSD 2026)`),
    ...line(372.4, '', '', 'Warner', '12" Single Red'),
    // The label wraps under its own row, close above the next one.
    ...line(359.6, 'Judas Priest', 'Live In LA', 'CMG', '1LP'),
    ...line(349.6, '', '', '(Sony)', ''),
  ],
  [
    ...line(546.2, 'Jeff Buckley', "Live à L'Olympia", 'Columbia/Legacy', '1CD'),
    ...line(533.4, 'Jeff Buckley', "Live à L'Olympia", 'Columbia/Legacy', '2LP'),
    ...line(520.6, 'Lil Peep', 'crybaby (10 Year Anniversary RSD Edition)', 'AWAL', 'LP'),
    ...line(507.8, 'Peaches', 'No Lube So Rude (PICTURE DISC VINYL)', 'Kill Rock Stars', 'Vinyl'),
    ...line(495, 'The Radha Krishna Temple (London)', 'The Radha Krishna Temple'),
    ...line(495, '', '', 'Demon Records - RSD', '1LP Color'),
    ...line(482.2, 'The Rolling Stones', 'The Rolling Stones RSD3 Mini-Turntable'),
    ...line(482.2, '', '', 'Crosley', 'Turntable'),
    ...line(469.4, 'Various Artists', 'Play On: A Raspberries Tribute', 'Flatiron', '3xLP'),
  ],
])

/** The trimmed Black Friday page's, with headings between the rows as the real one has (dompdf). */
export const FRIDAY_PDF = makePdf([
  [
    { s: 'BLACK FRIDAY 2026', x: 349.3, y: 496.9 },
    ...line(479.3, ...HEAD),
    ...line(457.9, 'CANADIAN EXCLUSIVE TITLES'),
    ...line(441.2, 'Billy Talent', 'Try Honesty (Neon Green 10" Vinyl)', 'Dine Alone', '10"'),
    ...line(425.3, 'Garolou', 'Garolou', 'Return To Analog', 'Limited black vinyl'),
    ...line(409.5, 'Offenbach', 'Coup de foudre !!', 'Return To Analog', 'Limited black vinyl'),
    ...line(393.7, 'Offenbach', 'Coup de foudre !!', 'Return To Analog', 'Limited picture disc'),
    ...line(373, 'CANADIAN ARTISTS'),
    ...line(356.3, 'Carly Rae Jepsen', 'Day and Night (Continued)', 'School Boy', '2 x LP'),
    ...line(335.6, 'INTERNATIONAL TITLES'),
    ...line(318.9, 'Frankie Goes To Hollywood', 'Relax: The Complete Story', 'Universal', '2 x LP'),
    ...line(303.1, 'The Beatles', 'Rubber Soul', 'Capitol/UMe', 'LP'),
    { s: 'Page 1 of 1', x: 682, y: 18.7 },
  ],
])
