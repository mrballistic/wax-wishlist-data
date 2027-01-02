import { z } from 'zod'

/** A country list ("market"): `us`, `uk`, `de`, … See docs/markets.md. */
export const MarketCodeSchema = z.string().regex(/^[a-z]{2,3}$/)
export type MarketCode = z.infer<typeof MarketCodeSchema>

/**
 * Contract v4 season fields. Both are present once an extra market's list is
 * merged into the season, and both are absent before that.
 */
const seasonMarketFields = {
  /** Every market the season covers: `us`, `uk`, then the rest alphabetically. */
  markets: z.array(MarketCodeSchema).min(1).optional(),
  /** Absolute URL of the season's extras.json. */
  extrasUrl: z.string().url().optional(),
  /**
   * Markets whose list this season is another market's plus their own extras,
   * and which market's: `{ "ca": "us" }`. The releases' `markets` already say
   * so; this tells the apps to add that not every record may arrive there.
   */
  basedOn: z
    .record(MarketCodeSchema, z.enum(['us', 'uk']))
    .refine((m) => Object.keys(m).length > 0, 'basedOn must not be empty')
    .optional(),
}
const marketFieldsTogether = (s: {
  markets?: unknown
  extrasUrl?: unknown
  basedOn?: unknown
}): boolean =>
  (s.markets === undefined) === (s.extrasUrl === undefined) &&
  (s.basedOn === undefined || s.markets !== undefined)
const MARKET_FIELDS_MESSAGE =
  'markets and extrasUrl must both be present or both be absent, and basedOn needs them'

/**
 * Season status, mirrored from the iOS app's CurrentSeasonDTO.status field.
 * Kept as a string literal union to match the JSON contract exactly.
 */
export const SeasonStatusSchema = z.enum(['upcoming', 'active', 'past'])
export type SeasonStatus = z.infer<typeof SeasonStatusSchema>

/**
 * Matches Swift `CurrentSeasonDTO` in WaxWishlist/Sources/DataContract/DTOs.swift.
 * All fields required; camelCase preserved.
 *
 * `contentUpdatedAt` is an ISO-8601 timestamp stamped every time the release
 * list for the current season is regenerated (e.g. a re-ingest that adds art
 * coverage). iOS clients compare it against their local copy and refetch
 * `releasesUrl` when the remote timestamp is newer. Optional on the wire for
 * backwards compatibility with clients that predate the field.
 */
export const CurrentSeasonSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be yyyy-MM-dd (matches SeasonDateParser)'),
    status: SeasonStatusSchema,
    releasesUrl: z.string().url(),
    artBaseUrl: z.string().url(),
    contentUpdatedAt: z.string().datetime({ offset: true }).optional(),
    ...seasonMarketFields,
  })
  .strict()
  .refine(marketFieldsTogether, MARKET_FIELDS_MESSAGE)
export type CurrentSeason = z.infer<typeof CurrentSeasonSchema>

/**
 * Matches Swift `SeasonDTO`. Note: SeasonDTO does NOT include `status`
 * in the Swift layer, but we keep it in seasons.json anyway so the
 * update-status workflow stays idempotent. The iOS decoder ignores
 * unknown keys by default.
 */
export const SeasonSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    status: SeasonStatusSchema,
    releasesUrl: z.string().url(),
    artBaseUrl: z.string().url(),
    /** As in current.json, for every season. Missing on one whose list hasn't changed since January 2027. */
    contentUpdatedAt: z.string().datetime({ offset: true }).optional(),
    ...seasonMarketFields,
  })
  .strict()
  .refine(marketFieldsTogether, MARKET_FIELDS_MESSAGE)
export type Season = z.infer<typeof SeasonSchema>

export const SeasonsListSchema = z.array(SeasonSchema)
export type SeasonsList = z.infer<typeof SeasonsListSchema>

/** Where a release is sold. `uk` comes from recordstoreday.co.uk's list. */
export const RegionSchema = z.enum(['us', 'uk'])
export type Region = z.infer<typeof RegionSchema>

/**
 * Category of an extra its country's organizer lists but says isn't an
 * exclusive. Only extras.json may hold it: shipped apps never read that file,
 * and Android 1.4 would print an unknown category as it stands.
 */
export const NOT_EXCLUSIVE = 'not-exclusive'

/**
 * Matches Swift `ReleaseDTO`. `discogsMasterId` and `artFilename` are optional
 * (nullable) — the iOS side uses `Int?` and `String?`.
 */
export const ReleaseSchema = z
  .object({
    id: z.string().min(1),
    artist: z.string().min(1),
    title: z.string().min(1),
    label: z.string().min(1),
    format: z.string().min(1),
    category: z
      .string()
      .min(1)
      .refine((c) => c !== NOT_EXCLUSIVE, `${NOT_EXCLUSIVE} is for extras.json only`),
    description: z.string(),
    discogsMasterId: z.number().int().positive().nullable(),
    artFilename: z.string().min(1).nullable(),
    /** Track listing as printed on recordstoreday.com, one line per entry. */
    tracklist: z.array(z.string().min(1)).optional(),
    /** Pressing size from recordstoreday.com; null when unknown. */
    quantity: z.number().int().positive().nullable().optional(),
    /** Barcode from recordstoreday.com; null when unknown. */
    upc: z
      .string()
      .regex(/^\d{8,14}$/)
      .nullable()
      .optional(),
    /** The release's recordstoreday.com page; null when unknown. */
    rsdUrl: z.string().url().nullable().optional(),
    /**
     * Where the release is sold. Absent when the season has no UK list
     * (read as US-only). Present on every release once a UK list has been
     * merged: `["us"]`, `["uk"]` (a UK exclusive) or `["us","uk"]`.
     */
    regions: z.array(RegionSchema).min(1).optional(),
    /**
     * Every market the release is sold in, core (`us`, `uk`) and extra.
     * Present on every release of a season with an extra market merged, and
     * on none otherwise. `regions` never holds an extra market: shipped apps
     * read an unknown region as a US release.
     */
    markets: z.array(MarketCodeSchema).min(1).optional(),
  })
  .strict()
export type Release = z.infer<typeof ReleaseSchema>

/** One release in extras.json: sold in no core market, so it has no `regions`. */
export const ExtraSchema = ReleaseSchema.omit({ regions: true })
  .extend({
    category: z.enum(['exclusive', NOT_EXCLUSIVE]),
    quantity: z.null(),
    upc: z.null(),
    markets: z.array(MarketCodeSchema).min(1),
  })
  .strict()
export type Extra = z.infer<typeof ExtraSchema>
export const ExtraListSchema = z.array(ExtraSchema)

/** True for releases on the US list: no `regions` (pre-UK data) or it includes `us`. */
export function isUsRelease(r: Pick<Release, 'regions'>): boolean {
  return r.regions === undefined || r.regions.includes('us')
}

/** A published Release reduced to the fields the extractors produce. */
export function toRawRelease(r: Release): RawRelease {
  return {
    id: r.id,
    artist: r.artist,
    title: r.title,
    label: r.label,
    format: r.format,
    category: r.category,
    description: r.description ?? '',
  }
}

/** One row of recordstoreday.co.uk's list, as printed. */
export const UkRowSchema = z
  .object({
    artist: z.string().min(1),
    title: z.string().min(1),
    label: z.string(),
    format: z.string().min(1),
  })
  .strict()
export type UkRow = z.infer<typeof UkRowSchema>

/**
 * Id a record of a country's own used to have → the row it was, and the release in
 * releases.json that row matches now. Publish reads it to tell a match from a loss.
 */
const MovedSchema = z.record(
  z.object({ row: z.string().min(1), release: z.string().min(1) }).strict(),
)
export type Moved = z.infer<typeof MovedSchema>

/** `releases/<season>/uk.json`: the parsed UK list the merge reads. */
export const UkListSchema = z
  .object({
    sourceUrl: z.string().url(),
    /** The PDF's ETag when fetched; the watcher re-merges when it changes. */
    etag: z.string().min(1).optional(),
    fetchedAt: z.string().datetime(),
    rows: z.array(UkRowSchema).min(1),
    /** UK exclusives that the US list has now too. */
    moved: MovedSchema.optional(),
  })
  .strict()
export type UkList = z.infer<typeof UkListSchema>

/**
 * `releases/<season>/uk-overrides.json` (optional): fixes for the fuzzy
 * matcher, keyed by UK row key (see `ukRowKey`). `match` pins a UK row to a
 * US release id; `ukOnly` forces a UK row to stay a UK exclusive. `correct`
 * replaces a slip in the list, by the key of the row as printed; the other two
 * then use the key of the corrected row. A new artist or title also gives a new
 * id, so correct a row before its season is published.
 */
export const UkOverridesSchema = z
  .object({
    match: z.record(z.string().min(1)).default({}),
    ukOnly: z.array(z.string().min(1)).default([]),
    correct: z
      .record(
        z
          .object({ artist: z.string().min(1), title: z.string().min(1), format: z.string().min(1) })
          .partial()
          .strict(),
      )
      .optional(),
  })
  .strict()
export type UkOverrides = z.infer<typeof UkOverridesSchema>

/** One app's line in app.json. */
const AppVersionSchema = z
  .object({
    /** The oldest version the feed supports: three numbers, no leading zeros. */
    minimum: z.string().regex(/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/),
    /** False: updating is advice. True: an older app takes no new lists until it is updated. */
    required: z.boolean(),
  })
  .strict()

/** `app.json` (repo root): the oldest app versions the feed supports. Both apps read it from 1.5. */
export const AppVersionsSchema = z
  .object({ version: z.literal(1), ios: AppVersionSchema, android: AppVersionSchema })
  .strict()
export type AppVersions = z.infer<typeof AppVersionsSchema>

/** One market in markets.json. */
export const MarketSchema = z
  .object({
    code: MarketCodeSchema,
    /** ISO 3166-1 alpha-2, uppercase. The first is the market's primary country. */
    countries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1),
  })
  .strict()
export type Market = z.infer<typeof MarketSchema>

/** `markets.json` (repo root): every market the pipeline can publish. Read by the apps. */
export const MarketsRegistrySchema = z
  .object({ version: z.literal(1), markets: z.array(MarketSchema).min(2) })
  .strict()
export type MarketsRegistry = z.infer<typeof MarketsRegistrySchema>

/** One row of an extra market's list, cleaned up by the market's adapter. */
export const MarketRowSchema = z
  .object({
    artist: z.string().min(1),
    title: z.string().min(1),
    label: z.string(),
    format: z.string().min(1),
    description: z.string().optional(),
    /** Kept here only; not published. */
    genre: z.string().optional(),
    coverUrl: z.string().url().optional(),
    /** The organizer lists it but says it isn't an exclusive. Absent otherwise. */
    notExclusive: z.literal(true).optional(),
  })
  .strict()
export type MarketRow = z.infer<typeof MarketRowSchema>

/** `releases/<season>/markets/<code>.json`: a market's parsed list. Pipeline state, not read by the apps. */
export const MarketListSchema = z
  .object({
    market: MarketCodeSchema,
    sourceUrl: z.string().url(),
    /** The list's ETag when the server sends one. */
    etag: z.string().min(1).optional(),
    fetchedAt: z.string().datetime(),
    /** The core market whose list this one adds to. Absent for a list that is complete in itself. */
    basedOn: RegionSchema.optional(),
    rows: z.array(MarketRowSchema).min(1),
    /** Row key → id in extras.json, so ids survive re-merges. */
    ids: z.record(z.string().min(1)).default({}),
    /** Row key in the overrides file → that row's key now, when the list has corrected its format since. */
    renamed: z.record(z.string().min(1)).optional(),
    /** Extras this list used to have that are main releases now. */
    moved: MovedSchema.optional(),
  })
  .strict()
export type MarketList = z.infer<typeof MarketListSchema>

/**
 * `releases/<season>/markets/<code>-overrides.json` (optional): fixes for the
 * matcher, keyed by the row key shown in the report. `match` pins a row to a
 * release id, `marketOnly` forces a row to stay off the US and UK lists, and
 * `skip` drops a row.
 */
export const MarketOverridesSchema = z
  .object({
    match: z.record(z.string().min(1)).default({}),
    marketOnly: z.array(z.string().min(1)).default([]),
    skip: z.array(z.string().min(1)).default([]),
    /** Slips of the list, by the key of the row as printed. A new artist or title also gives a new id. */
    correct: z
      .record(
        z
          .object({
            artist: z.string().min(1),
            title: z.string().min(1),
            label: z.string(),
            format: z.string().min(1),
            description: z.string(),
          })
          .partial()
          .strict(),
      )
      .optional(),
  })
  .strict()
export type MarketOverrides = z.infer<typeof MarketOverridesSchema>

export const ReleaseListSchema = z.array(ReleaseSchema)
export type ReleaseList = z.infer<typeof ReleaseListSchema>

/**
 * Raw release produced by the PDF parser, before Discogs enrichment.
 * Superset-compatible with `Release` except for enrichment-derived fields.
 */
export const RawReleaseSchema = z
  .object({
    id: z.string().min(1),
    artist: z.string().min(1),
    title: z.string().min(1),
    label: z.string().min(1),
    format: z.string().min(1),
    category: z.string().min(1),
    description: z.string(),
  })
  .strict()
export type RawRelease = z.infer<typeof RawReleaseSchema>

/**
 * Multi-source album art cascade types (FR-F-003 in docs/FEATURE_PRD_multi_source_art.md).
 *
 * The cascade picks art per release in priority order:
 *   tier 3 (`manual`) beats tier 1 (`discogs`) beats tier 2 (`musicbrainz`) beats tier 4 (`none`).
 *
 * Sources surface their result as {@link ArtLookupResult}. A successful lookup
 * has a non-null `artFilename`; a miss has `artFilename: null` and the cascade
 * continues to the next tier.
 */
export type ArtTier =
  | 'manual'
  | 'rsd-site'
  | 'rsd-bucket'
  /** The exact pressing's own picture. */
  | 'discogs-release'
  /** The master's picture, which may be any edition's. */
  | 'discogs'
  | 'musicbrainz'
  | 'none'

export interface ArtLookupResult {
  releaseId: string
  tier: ArtTier
  /** Remote URL the art was fetched from. Null for manual and no-art results. */
  sourceUrl: string | null
  artFilename: string | null
}

export interface ArtSource {
  name: ArtTier
  lookup(release: RawRelease): Promise<ArtLookupResult | null>
}
