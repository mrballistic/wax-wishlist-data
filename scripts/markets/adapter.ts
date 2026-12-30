import type { MarketRow, Region } from '../types.js'

import type { FetchedList } from './fetch.js'

/** Where a market's list for a season is. */
export interface MarketListLink {
  url: string
  /** The server's ETag, when it sends one. */
  etag?: string
  /** The list itself, when `discover` had to download it, so it isn't fetched twice in a run. */
  body?: Buffer
}

/** No list to be had, and why. */
export interface MarketListMissing {
  missing: string
  /** Nobody looked: this season's list can't be found by itself, only merged by hand. */
  manual?: true
}

/** A row the adapter left out on purpose, and why. Shown in the report. */
export interface SkippedRow {
  /** "Artist: Title (format)", as a human would look it up. */
  row: string
  reason: string
}

export interface ParsedMarketList {
  rows: MarketRow[]
  skipped: SkippedRow[]
}

/** What `parse` may use besides the list itself. */
export interface ParseContext {
  seasonId: string
  /** The rows saved from this list last time, if any. */
  saved?: MarketRow[] | undefined
  /** Fetch a second file the list links to; null when it isn't there. */
  fetchMore: (url: string) => Promise<Pick<FetchedList, 'body'> | null>
}

/** What is different about one season's list. */
export interface SeasonRules {
  minRows?: number
  minMatchShare?: number
  /** More rows than this means the list isn't what `basedOn` takes it for. */
  maxRows?: number
  /**
   * The list only adds to this core market's: everything sold there counts as
   * sold here too, and the apps say that not all of it may arrive.
   */
  basedOn?: Region
}

/**
 * One extra market's source. `parse` hands back rows in this repo's house
 * style (see docs/markets.md): artists in natural order and case, no event
 * tags in titles, straight inch marks and `2xLP` disc counts in formats. The
 * merge, the ids and everything after them are the same for every market.
 */
export interface MarketAdapter {
  code: string
  /** Fewer parsed rows than this means the parse failed. */
  minRows: number
  /** Share of rows that must match releases.json, or the list is another event's. */
  minMatchShare: number
  /** The list for this season, or why there is none to read. Throws when the source can't be reached. */
  discover(seasonId: string, fetchImpl?: typeof fetch): Promise<MarketListLink | MarketListMissing>
  /** Throws when the source doesn't look as expected. */
  parse(body: Buffer, context: ParseContext): Promise<ParsedMarketList>
  /** Rules for this season where they differ from the ones above. */
  rules?(seasonId: string): SeasonRules
  /** Nothing is fetched from this market's site unless this repository variable is `on` (switches.ts). */
  optIn?: string
  /** The organizer lets us use its covers only where no other source has one. */
  coversAreLastResort?: true
}
