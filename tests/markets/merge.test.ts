import { describe, expect, it } from 'vitest'

import {
  formatMarketReport,
  type MarketInput,
  marketRowKey,
  type MarketsMerge,
  matchShare,
  mergeMarkets,
} from '../../scripts/markets/merge.js'
import {
  type Extra,
  type MarketList,
  type MarketOverrides,
  type MarketRow,
  type Release,
  ExtraSchema,
} from '../../scripts/types.js'

const core = (id: string, artist: string, title: string, over: Partial<Release> = {}): Release => ({
  id,
  artist,
  title,
  label: 'L',
  format: 'LP',
  category: 'exclusive',
  description: '',
  discogsMasterId: null,
  artFilename: `${id}.jpg`,
  ...over,
})
const row = (artist: string, title: string, over: Partial<MarketRow> = {}): MarketRow => ({
  artist,
  title,
  label: 'Lab',
  format: 'LP',
  ...over,
})
const input = (
  market: string,
  rows: MarketRow[],
  over: Partial<MarketOverrides> = {},
  ids: Record<string, string> = {},
): MarketInput => ({
  list: {
    market,
    sourceUrl: `https://example.com/${market}`,
    fetchedAt: '2026-12-29T00:00:00.000Z',
    rows,
    ids,
  },
  overrides: { match: {}, marketOnly: [], skip: [], ...over },
})

const CORE = [
  core('abba-gold', 'ABBA', 'Gold'),
  core('the-coral-butterfly-house', 'The Coral', 'Butterfly House', { regions: ['uk'] }),
]

describe('mergeMarkets', () => {
  it('prints a shared extra from the list that describes it, whichever comes first', () => {
    const ca = input('ca', [row('Falco', 'Emotional', { label: '', format: 'LP' })])
    const de = input('de', [
      row('Falco', 'Emotional (Live)', { format: 'LP, 140g, Gold', description: 'Aus Wien' }),
    ])
    const { extras } = mergeMarkets(CORE, [ca, de])
    expect(extras).toMatchObject([
      {
        id: 'falco-emotional',
        title: 'Emotional (Live)',
        label: 'Lab',
        format: 'LP, 140g, Gold',
        description: 'Aus Wien',
        markets: ['ca', 'de'],
      },
    ])
    // With no description anywhere, only a missing label is filled in.
    const plain = input('de', [row('Falco', 'Emotional (Live)', { format: 'LP Gold' })])
    expect(mergeMarkets(CORE, [ca, plain]).extras).toMatchObject([
      { title: 'Emotional', label: 'Lab', format: 'LP', description: '' },
    ])
  })

  it('adding Canada to a season changes nothing Germany’s shoppers see', () => {
    const de = input('de', [
      row('Falco', 'Emotional (Live)', { format: 'LP Gold', description: 'Aus Wien' }),
    ])
    const before = mergeMarkets(CORE, [de])
    const ca = input('ca', [row('Falco', 'Emotional', { label: '' }), row('Garolou', 'Garolou')])
    const saved = { ...de, list: before.lists[0] as MarketList }
    const { extras } = mergeMarkets(CORE, [saved, ca], before.extras)
    const falco = extras.find((e) => e.markets.includes('de'))
    expect(falco).toEqual({ ...before.extras[0], markets: ['ca', 'de'] })
  })

  it('matches rows to US and UK releases, and makes extras of the rest', () => {
    const m = mergeMarkets(CORE, [
      input('de', [
        row('Abba', 'Gold (Remastered)'),
        row('Coral, The', 'Butterfly House'),
        row('Sterne, The', 'Posen', { description: 'Aus Hamburg', format: '2xLP', genre: 'INDIE' }),
      ]),
    ])
    expect([...m.soldIn]).toEqual([
      ['abba-gold', ['de']],
      ['the-coral-butterfly-house', ['de']],
    ])
    expect(m.extras).toEqual([
      {
        id: 'the-sterne-posen',
        artist: 'The Sterne',
        title: 'Posen',
        label: 'Lab',
        format: '2xLP',
        category: 'exclusive',
        description: 'Aus Hamburg',
        discogsMasterId: null,
        artFilename: 'the-sterne-posen.jpg',
        quantity: null,
        upc: null,
        markets: ['de'],
      },
    ])
    for (const e of m.extras) ExtraSchema.parse(e)
    expect(m.lists[0]?.ids).toEqual({ 'sterne-the-posen-2xlp': 'the-sterne-posen' })
  })

  it('is one-to-one: a second format of a matched title is an extra with a suffixed id', () => {
    const rows = [
      row('ABBA', 'Gold', { format: 'CD' }),
      row('ABBA', 'Gold', { format: 'LP' }),
      row('ABBA', 'Gold', { format: '7"' }),
    ]
    const m = mergeMarkets(CORE, [input('de', rows)])
    expect(m.results[0]?.matches.map((x) => x.row.format)).toEqual(['LP'])
    expect(m.extras.map((e) => [e.id, e.format])).toEqual([
      ['abba-gold-de', 'CD'],
      ['abba-gold-de-2', '7"'],
    ])
  })

  it('keeps ids across re-merges, even when a new row would now take the plain slug', () => {
    const lp = row('Kraan', 'Tapes')
    const cd = row('Kraan', 'Tapes', { format: 'CD' })
    const first = mergeMarkets(CORE, [input('de', [lp])])
    expect(first.extras[0]?.id).toBe('kraan-tapes')
    const second = mergeMarkets(
      CORE,
      [input('de', [cd, lp], {}, first.lists[0]?.ids)],
      first.extras,
    )
    expect(second.lists[0]?.ids).toEqual({
      'kraan-tapes-lp': 'kraan-tapes',
      'kraan-tapes-cd': 'kraan-tapes-de',
    })
    expect(second.results[0]?.extras.map((e) => e.isNew)).toEqual([true, false])
  })

  describe('a revision that corrects a format', () => {
    /** Merge `lists` one after another, each on top of what the one before saved. */
    const revise = (lists: MarketRow[][], over: Partial<MarketOverrides> = {}, on = CORE) => {
      let saved: MarketList | undefined
      let extras: Extra[] = []
      return lists.map((rows) => {
        const next = input('de', rows, over)
        if (saved) {
          next.list = { ...next.list, ids: saved.ids, renamed: saved.renamed }
          next.previousRows = saved.rows
        }
        const m = mergeMarkets(on, [next], extras)
        saved = m.lists[0]
        extras = m.extras.map((e) => ({ ...e, discogsMasterId: e.discogsMasterId ?? 7 }))
        return m
      })
    }
    const idsByFormat = (m: MarketsMerge) => m.extras.map((e) => [e.format, e.id])
    const lateef = (format: string) => row('Yusef Lateef', 'Lost in Sound', { format })

    it('keeps the id, through every correction', () => {
      const all = revise([[lateef('LP')], [lateef('LP (red)')], [lateef('2xLP (red)')]])
      expect(all.map((m) => m.extras.map((e) => e.id))).toEqual(
        Array(3).fill(['yusef-lateef-lost-in-sound']),
      )
      expect(all[2]?.extras[0]?.discogsMasterId).toBe(7)
      expect(all[2]?.results[0]?.extras[0]?.isNew).toBe(false)
      expect(all[2]?.lists[0]?.ids).toEqual({
        'yusef-lateef-lost-in-sound-2xlp-red': 'yusef-lateef-lost-in-sound',
      })
    })

    it('keeps both ids when a title has two formats and either or both change', () => {
      const [first, one, both] = revise([
        [lateef('LP'), lateef('CD')],
        [lateef('2xCD'), lateef('LP')],
        [lateef('3xCD'), lateef('LP (red)')],
      ])
      const [lp, cd] = ['yusef-lateef-lost-in-sound', 'yusef-lateef-lost-in-sound-de']
      expect(first && idsByFormat(first)).toEqual([
        ['LP', lp],
        ['CD', cd],
      ])
      expect(new Map(one && (idsByFormat(one) as [string, string][]))).toEqual(
        new Map([
          ['LP', lp],
          ['2xCD', cd],
        ]),
      )
      expect(new Map(both && (idsByFormat(both) as [string, string][]))).toEqual(
        new Map([
          ['LP (red)', lp],
          ['3xCD', cd],
        ]),
      )
    })

    it('gives a new format its own id while the old row is still there', () => {
      const [, second] = revise([[lateef('LP')], [lateef('LP (red)'), lateef('LP')]])
      expect(second?.lists[0]?.ids).toEqual({
        'yusef-lateef-lost-in-sound-lp': 'yusef-lateef-lost-in-sound',
        'yusef-lateef-lost-in-sound-lp-red': 'yusef-lateef-lost-in-sound-de',
      })
    })

    it('doesn’t hand an id to another title', () => {
      const [, second] = revise([
        [row('Kraan', 'Tapes')],
        [row('Kraan', 'Tapes II', { format: 'CD' })],
      ])
      expect(second?.extras.map((e) => e.id)).toEqual(['kraan-tapes-ii'])
    })

    it('takes the row’s overrides along, and says so, on every later merge', () => {
      const wahr = (format: string) => row('Jon Anderson', 'Wahr', { format })
      const on = [...CORE, core('true', 'Jon Anderson & The Band Geeks', 'True')]
      const gold = (format: string) => row('ABBA', 'Gold', { format })
      const list = (f: string) => [wahr(f), gold(f), row('Kraan', 'Tapes', { format: f })]
      const all = revise(
        [list('LP'), list('LP (red)'), list('LP (red)'), list('2xLP'), list('LP')],
        {
          match: { 'jon-anderson-wahr-lp': 'true' },
          marketOnly: ['abba-gold-lp'],
          skip: ['kraan-tapes-lp'],
        },
        on,
      )
      for (const m of all) {
        expect(m.soldIn.get('true')).toEqual(['de'])
        expect(m.extras.map((e) => e.id)).toEqual(['abba-gold-de'])
        expect(m.results[0]?.staleOverrides).toEqual([])
      }
      expect(all[3]?.results[0]?.movedOverrides).toEqual([
        { from: 'jon-anderson-wahr-lp', to: 'jon-anderson-wahr-2xlp' },
        { from: 'abba-gold-lp', to: 'abba-gold-2xlp' },
        { from: 'kraan-tapes-lp', to: 'kraan-tapes-2xlp' },
      ])
      // Corrected back: the overrides name real rows again, so nothing is left to remember.
      expect(all[4]?.lists[0]).not.toHaveProperty('renamed')
      const result = all[3]?.results[0]
      expect(result && formatMarketReport(result, 'x')).toContain(
        '- `abba-gold-lp` → `abba-gold-2xlp`',
      )
    })

    it('leaves a list alone that no override was moved for', () => {
      const [, second] = revise([[lateef('LP')], [lateef('CD')]])
      expect(second?.lists[0]).not.toHaveProperty('renamed')
    })
  })

  it('keeps an extra’s Discogs id, and its description when the list drops it', () => {
    const before = mergeMarkets(CORE, [
      input('de', [row('Kraan', 'Tapes', { description: 'Alt' })]),
    ])
    const known = before.extras.map((e) => ({ ...e, discogsMasterId: 7 }))
    const after = mergeMarkets(CORE, [input('de', [row('Kraan', 'Tapes')])], known)
    expect(after.extras[0]).toMatchObject({ discogsMasterId: 7, description: 'Alt' })
  })

  it('promotes an extra that joins the core list', () => {
    const inputs = [input('de', [row('Kraan', 'Tapes')], {}, { 'kraan-tapes-lp': 'kraan-tapes' })]
    const m = mergeMarkets([...CORE, core('kraan-tapes', 'Kraan', 'Tapes')], inputs)
    expect(m.extras).toEqual([])
    expect(m.soldIn.get('kraan-tapes')).toEqual(['de'])
    expect(m.lists[0]?.ids).toEqual({})
  })

  it('gives an extra a new id when a different core release takes the old one', () => {
    const ids = { 'kraan-tapes-cd': 'kraan-tapes' }
    const m = mergeMarkets(
      [core('kraan-tapes', 'Kraan', 'Tapes')],
      [
        input(
          'de',
          [row('Kraan', 'Tapes', { format: 'CD' })],
          { marketOnly: ['kraan-tapes-cd'] },
          ids,
        ),
      ],
    )
    expect(m.extras.map((e) => e.id)).toEqual(['kraan-tapes-de'])
  })

  describe('a row the organizer marks as not exclusive', () => {
    const plain = row('Kraan', 'Tapes')
    const marked = { ...plain, notExclusive: true as const }

    it('matches like any other, leaving the release as it is', () => {
      const gold = { ...row('ABBA', 'Gold'), notExclusive: true as const }
      const m = mergeMarkets(CORE, [input('de', [gold])])
      expect(m.soldIn.get('abba-gold')).toEqual(['de'])
      expect(m.extras).toEqual([])
    })

    it('becomes an extra that isn’t labeled exclusive', () => {
      const m = mergeMarkets(CORE, [input('de', [marked])])
      expect(m.extras).toMatchObject([{ id: 'kraan-tapes', category: 'not-exclusive' }])
    })

    it('keeps its id and Discogs id when a revision adds or drops the marker', () => {
      let list = input('de', [plain]).list
      let extras = mergeMarkets(CORE, [input('de', [plain])]).extras.map((e) => ({
        ...e,
        discogsMasterId: 7,
      }))
      for (const [next, category] of [
        [marked, 'not-exclusive'],
        [plain, 'exclusive'],
      ] as const) {
        const m = mergeMarkets(CORE, [input('de', [next], {}, list.ids)], extras)
        expect(m.extras).toMatchObject([{ id: 'kraan-tapes', category, discogsMasterId: 7 }])
        expect(m.results[0]?.extras[0]?.isNew).toBe(false)
        extras = m.extras.map((e) => ({ ...e, discogsMasterId: 7 }))
        list = m.lists[0] ?? list
      }
    })

    it('is exclusive if any market says so, whichever comes first', () => {
      for (const [ca, de] of [
        [plain, marked],
        [marked, plain],
      ] as const) {
        const m = mergeMarkets(CORE, [input('ca', [ca]), input('de', [de])])
        expect(m.extras).toMatchObject([{ markets: ['ca', 'de'], category: 'exclusive' }])
      }
    })

    it('is counted in the report', () => {
      const gold = { ...row('ABBA', 'Gold'), notExclusive: true as const }
      const [result] = mergeMarkets(CORE, [input('de', [gold, marked, row('X1', 'Y1')])]).results
      if (!result) throw new Error('no result')
      const text = formatMarketReport(result, '2027-april')
      expect(text).toContain('Marked not exclusive: 2 (1 matched, 1 extras).')
      expect(text).toContain('Kraan — Tapes (LP) `kraan-tapes-lp` (not exclusive)')
      const [none] = mergeMarkets(CORE, [input('de', [plain])]).results
      expect(none && formatMarketReport(none, 'x')).not.toContain('not exclusive')
    })
  })

  describe('with a second extra market', () => {
    const de = row('Kraan', 'Tapes (Farbig)')
    const ca = row('Kraan', 'Tapes', { description: 'From Canada' })

    it('puts both markets on one extra', () => {
      const m = mergeMarkets(CORE, [input('de', [de]), input('ca', [ca, row('Rush', 'Moving')])])
      expect(m.extras.map((e) => [e.id, e.markets])).toEqual([
        ['kraan-tapes', ['ca', 'de']],
        ['rush-moving', ['ca']],
      ])
      expect(m.results.map((r) => r.market)).toEqual(['ca', 'de'])
      // Nothing changes on a re-merge from what was saved.
      const again = mergeMarkets(
        CORE,
        m.lists.map((list) => ({ list, overrides: { match: {}, marketOnly: [], skip: [] } })),
        m.extras,
      )
      expect(again.extras).toEqual(m.extras)
      expect(again.lists).toEqual(m.lists)
    })

    it('keeps the id an extra already had when a market that sorts first arrives later', () => {
      const before = mergeMarkets(CORE, [input('de', [de])])
      expect(before.extras[0]?.id).toBe('kraan-tapes-farbig')
      const after = mergeMarkets(
        CORE,
        [input('de', [de], {}, before.lists[0]?.ids), input('ca', [ca])],
        before.extras,
      )
      expect(after.extras.map((e) => [e.id, e.markets])).toEqual([
        ['kraan-tapes-farbig', ['ca', 'de']],
      ])
    })

    it('drops only its own mark when a market is removed', () => {
      const both = mergeMarkets(CORE, [input('de', [de]), input('ca', [ca])])
      const list = both.lists.find((l) => l.market === 'de')
      if (!list) throw new Error('no list')
      const one = mergeMarkets(CORE, [{ ...input('de', []), list }], both.extras)
      expect(one.extras.map((e) => [e.id, e.markets])).toEqual([['kraan-tapes', ['de']]])
    })
  })

  describe('overrides', () => {
    const typo = row('Alabster DePlume', 'Dear Children')
    const release = core('alabaster', 'Alabaster DePlume', 'Dear Children of Ours')

    it('match pins a row to a release the matcher missed', () => {
      const plain = mergeMarkets([release], [input('de', [typo])])
      expect(plain.extras).toHaveLength(1)
      expect(plain.results[0]?.nearMisses).toMatchObject([
        { key: marketRowKey(typo), release: { id: 'alabaster' } },
      ])
      const pinned = mergeMarkets(
        [release],
        [input('de', [typo], { match: { [marketRowKey(typo)]: 'alabaster' } })],
      )
      expect(pinned.extras).toEqual([])
      expect(pinned.soldIn.get('alabaster')).toEqual(['de'])
    })

    it('match can pin a row to another market’s extra', () => {
      const m = mergeMarkets(CORE, [
        input('ca', [row('Kraan', 'Tapes')]),
        input('de', [row('Gruppe Kraan', 'Bänder')], {
          match: { 'gruppe-kraan-bander-lp': 'kraan-tapes' },
        }),
      ])
      expect(m.extras.map((e) => [e.id, e.markets])).toEqual([['kraan-tapes', ['ca', 'de']]])
    })

    it('marketOnly keeps a row off the core list; skip drops it', () => {
      const rows = [row('ABBA', 'Gold'), row('Kraan', 'Tapes')]
      const m = mergeMarkets(CORE, [
        input('de', rows, { marketOnly: ['abba-gold-lp'], skip: ['kraan-tapes-lp'] }),
      ])
      expect(m.soldIn.size).toBe(0)
      expect(m.extras.map((e) => e.id)).toEqual(['abba-gold-de'])
      expect(m.results[0]?.skipped).toEqual([
        { row: 'Kraan: Tapes (LP)', reason: 'skipped in the overrides' },
      ])
    })

    it('reports keys that name nothing', () => {
      const m = mergeMarkets(CORE, [
        input('de', [row('ABBA', 'Gold')], {
          match: { gone: 'abba-gold', 'abba-gold-lp': 'no-such-id' },
          marketOnly: ['gone-too'],
          skip: ['also-gone'],
        }),
      ])
      expect(m.results[0]?.staleOverrides).toEqual([
        'gone',
        'abba-gold-lp',
        'gone-too',
        'also-gone',
      ])
      expect(m.soldIn.get('abba-gold')).toEqual(['de'])
    })
  })

  it('skips a row listed twice in the same format', () => {
    const m = mergeMarkets(CORE, [input('de', [row('Kraan', 'Tapes'), row('Kraan', 'Tapes')])])
    expect(m.extras).toHaveLength(1)
    expect(m.results[0]?.skipped).toEqual([{ row: 'Kraan: Tapes (LP)', reason: 'listed twice' }])
  })
})

describe('formatMarketReport', () => {
  it('lists counts, matches to check, possible misses, skipped rows and extras', () => {
    const m = mergeMarkets(
      [
        core('mighty', 'The Mighty Rootsmen', 'Strike Back Volume Two Live Again'),
        CORE[0] as Release,
      ],
      [
        input('de', [
          row('The Mighty Rootsmen', 'Strike Dub Hits Again', { format: 'CD' }),
          row('Kraan', 'Tapes'),
          row('Kraan', 'Tapes'),
        ]),
      ],
    )
    const [result] = m.results
    if (!result) throw new Error('no result')
    const text = formatMarketReport(result, '2027-april')
    expect(matchShare(result)).toBe(0.5)
    expect(text).toContain('## de list for 2027-april')
    expect(text).toContain('3 rows: 1 on the US or UK list (50%), 1 extras (1 new), 1 skipped.')
    expect(text).toContain('### Check these matches')
    expect(text).toContain('→ `mighty`')
    expect(text).toContain('Kraan: Tapes (LP): listed twice')
    expect(text).toContain('Kraan — Tapes (LP) `kraan-tapes-lp`')
    expect(text).not.toContain('Stale overrides')
  })
})
