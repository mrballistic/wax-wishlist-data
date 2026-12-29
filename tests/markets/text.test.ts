import { describe, expect, it } from 'vitest'

import {
  decodeEntities,
  fixApostrophes,
  htmlToText,
  recase,
  straightInches,
  uninvertArtist,
} from '../../scripts/markets/text.js'

describe('html text', () => {
  it('decodes numeric and named entities, and flattens markup and whitespace', () => {
    expect(decodeEntities('7&#8243; R&amp;B &#x201E;x&#8220; &unknown;')).toBe(
      '7″ R&B „x“ &unknown;',
    )
    expect(htmlToText('INHALT\n <b>(Anzahl)</b>&nbsp;')).toBe('INHALT (Anzahl)')
  })
})

describe('straightInches', () => {
  it.each([
    ['12″ Maxi', '12" Maxi'],
    ['12“', '12"'],
    ['7“ Single', '7" Single'],
    ['7Inch', '7"'],
    ['additional 7inch', 'additional 7"'],
    ['4 Track Split -7 Inch', '4 Track Split -7"'],
  ])('%s → %s', (raw, want) => expect(straightInches(raw)).toBe(want))

  it('leaves a quoted number alone', () => {
    expect(straightInches('Europe „90“')).toBe('Europe „90“')
  })
})

describe('fixApostrophes', () => {
  it.each([
    ['Changin‘ Times', 'Changin’ Times'],
    ['Rock ’n‘ Roll', 'Rock ’n’ Roll'],
    ['Tell ‚Em About It', 'Tell ’Em About It'],
    ['Hope ‚In My Tribe‘ and more', 'Hope ‚In My Tribe‘ and more'],
    ['‚Blind Man’s Zoo‘', '‚Blind Man’s Zoo‘'],
  ])('%s → %s', (raw, want) => expect(fixApostrophes(raw)).toBe(want))
})

describe('uninvertArtist', () => {
  it.each([
    ['HARDY, FRANÇOISE', 'FRANÇOISE HARDY'],
    ['FALL, THE', 'THE FALL'],
    ['BUCKETHEADS,THE', 'THE BUCKETHEADS'],
    ['JESUS AND MARY CHAIN, THE', 'THE JESUS AND MARY CHAIN'],
    ['BLAKEY, ART & JAZZ MESSENGERS, The', 'ART BLAKEY & The JAZZ MESSENGERS'],
    ['HARRIS, CALVIN & DOUGLAS, CLEMENTINE', 'CALVIN HARRIS & CLEMENTINE DOUGLAS'],
    [
      'HELIOCENTRICS, THE/ALLEN, MARSHALL /SCOTT, KNOEL FT. BILAL',
      'THE HELIOCENTRICS / MARSHALL ALLEN / KNOEL SCOTT FT. BILAL',
    ],
    [
      'ALL SEEING I, THE & CROOKED MAN (FEAT. PHIL OAKEY)',
      'THE ALL SEEING I & CROOKED MAN (FEAT. PHIL OAKEY)',
    ],
    ['VARIATIONS, LES', 'LES VARIATIONS'],
    // Not inversions.
    ['10,000 MANIACS', '10,000 MANIACS'],
    ['RZA, VARIOUS ARTISTS', 'RZA, VARIOUS ARTISTS'],
    ['RZA, JUICE CREW (BIG DADDY KANE, CRAIG G)', 'RZA, JUICE CREW (BIG DADDY KANE, CRAIG G)'],
    ['MAD X , TARA LEW AND MEELO MEDINA', 'MAD X , TARA LEW AND MEELO MEDINA'],
    ['KPOP CAST, HUNTR/X, SAJA BOYS', 'KPOP CAST, HUNTR/X, SAJA BOYS'],
    ['Earth, Wind & Fire', 'Earth, Wind & Fire'],
    ['AC/DC', 'AC/DC'],
  ])('%s → %s', (raw, want) => expect(uninvertArtist(raw)).toBe(want))
})

describe('recase', () => {
  it.each([
    ['SOFT CELL', '', 'Soft Cell'],
    ['FREDDIE MCGREGOR', 'Der Sänger Freddie McGregor', 'Freddie McGregor'],
    ['XTC', '', 'XTC'],
    ['KATSEYE', 'Die Band KATSEYE hat ein neues Album', 'KATSEYE'],
    ['AIR', 'Das Duo Air live in Athen', 'Air'],
    ['W.A.S.P.', '', 'W.A.S.P.'],
    ['13TH FLOOR ELEVATORS', '', '13th Floor Elevators'],
    ['DR. JOHN & THE WDR BIG BAND', '', 'Dr. John & The WDR Big Band'],
    ['ORCHESTRAL MANOEUVRES IN THE DARK', '', 'Orchestral Manoeuvres in the Dark'],
    ['SINÉAD O’CONNOR', '', 'Sinéad O’Connor'],
    // The same shouting in the description proves nothing.
    ['VON HIER AN BLIND', 'Das Album VON HIER AN BLIND ist wieder da', 'Von Hier An Blind'],
    ['Taylor Swift', 'TAYLOR SWIFT', 'Taylor Swift'],
  ])('%s → (%s) %s', (raw, context, want) => expect(recase(raw, context)).toBe(want))
})
