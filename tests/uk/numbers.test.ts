import { describe, expect, it } from 'vitest'

import { compareNumbers, numberValue, seriesNumbers } from '../../scripts/uk/numbers.js'

const read = (title: string): string =>
  [...seriesNumbers(title)].map(([kind, n]) => `${kind} ${[...n].join('+')}`).join(', ')

describe('seriesNumbers', () => {
  it.each([
    ['On A Back Porch, Vol. 3', 'volume 3'],
    ['The Lost Tapes Vol.7', 'volume 7'],
    ['Live At Easy Street Records Vol II', 'volume 2'],
    ['GarciaLive Volume Eight: November 23rd, 1991', 'volume 8'],
    ['Hits Vols. 1-3', 'volume 1+2+3'],
    ['#1', 'volume 1'],
    ['Life After Love Pt 1 & 2', 'part 1+2'],
    ['Life After Love, Part 1 & Act 2', 'part 1+2'],
    ['The Wall, Part One', 'part 1'],
    ['Live, Disc 2', 'disc 2'],
    ['Sessions, Vol. IV, Part 2', 'volume 4, part 2'],
    ['White Gloves ii / M. Blanc', 'bare 2'],
    ['Read & Burn 03 (+ 3)', 'bare 3'],
    // Years, sizes, disc counts, anniversaries, and words that only look alike.
    ['Archive (1981-1990)', ''],
    ['2112', ''],
    ['Rarities 75-76', ''],
    ["Decade of Decadence '81 - '91", ''],
    ['Live in Paris 85', ''],
    ['Live From The Roxy 1982 2LP', ''],
    ['Duvet 25th Anniversary 7"', ''],
    ['Thirty-Three & 1/3', ''],
    ['Part Of The Mix', ''],
    ['Set 2xLP', ''],
    ['Vol. Civil', ''],
  ])('%s: %s', (title, want) => expect(read(title)).toBe(want))
})

it('reads Roman numerals and words', () => {
  expect(['iv', 'IX', 'xiv', 'XX', 'two', '08'].map(numberValue)).toEqual([4, 9, 14, 20, 2, 8])
})

describe('compareNumbers', () => {
  it.each([
    ['Hits Vol. 4', 'Hits Vol. 3', 'differ'],
    ['Hits Volume Two', 'Hits Vol. III', 'differ'],
    ['Hits 2', 'Hits, Volume 3', 'differ'],
    ['Suite, Part 1', 'Suite, Part 2', 'differ'],
    ['Live, Disc 1', 'Live, Disc 2', 'differ'],
    ['Hits Vol. 1 & 2', 'Hits Vol. 1', 'differ'],
    ['Hits Vol. 2, Part 1', 'Hits Vol. 2, Part 2', 'differ'],
    ['Hits Volume Two', 'Hits (Vol. II)', 'same'],
    ['Hits 2', 'Hits Vol. 2', 'same'],
    ['Live 1996', 'Live 96', 'same'],
    ['Strike Back', 'Strike Back (Volume 2)', 'one-sided'],
    ['Hits Vol. 2', 'Hits Vol. 2, Part 1', 'one-sided'],
    ['Discs 1 & 2', 'Hits Vol. 2', 'one-sided'],
  ])('%s / %s: %s', (a, b, want) => {
    expect(compareNumbers(a, b)).toBe(want)
    expect(compareNumbers(b, a)).toBe(want)
  })
})
