# Feature PRD: Markets (data contract v4)

Status: draft, 2026-12-28. Owner: Todd Greco.
Repos: `wax-wishlist-data` (owns the contract), `wax-wishlist-ios`, `wax-wishlist-android`.
Supersedes nothing. Extends `docs/uk-regions.md` (contract v3), which stays in force.

---

## 1. Overview

Wax Wishlist covers two Record Store Day lists today: the US list and the UK list. Other countries publish their own lists, with titles a US or UK shopper can't buy. The two direct competitors already cover several countries.

This feature adds **markets**: any number of country lists per season, merged into one catalog, without breaking any shipped app version. Germany (which also serves Austria and Switzerland) is the first new market. Australia and Italy follow on the same contract with no further app release.

**Why a new contract instead of more `regions` values.** Shipped clients (iOS 1.4.0, Android 1.4.0) read a release whose `regions` holds only unknown codes as a US release (`ShoppingRegion.effective`, `RegionRules.effectiveRegions`). A `["de"]` release in `releases.json` would show to every US shopper as buyable in the US. So v4 leaves `releases.json` and `regions` exactly as they are and puts everything new where old clients never look.

- **Deployment target:** static JSON and art in `wax-wishlist-data`, served from `raw.githubusercontent.com`. No backend, no accounts, no analytics.
- **Primary persona:** a collector who shops Record Store Day outside the US and UK, starting with Germany, Austria, and Switzerland.
- **Deadline:** the 2026 April list was published on 4 February 2026. Target: the data repo and both apps are live before 1 February 2027, so the 2027 April list lands with markets working.

---

## 2. Goals and non-goals

### Goals

- G1. A shopper in Germany, Austria, or Switzerland sees their own list by default, on first launch, with no setup.
- G2. Shipped clients (iOS 1.4.0, Android 1.4.0, and earlier) behave exactly as today after v4 data is published. Zero changed bytes in the fields they read.
- G3. Adding a market after this release needs a pipeline adapter and one `markets.json` entry. It needs no app release and no new translated strings.
- G4. A release has one identity across all markets, so "Other regions" browsing and the wishlist keep working across lists.
- G5. Wishlists and Day-of results survive the upgrade on both platforms.

### Non-goals

- NG1. Store finders, maps, or per-store stock.
- NG2. Translating release data. Artist, title, label, format, and description ship as the source list prints them.
- NG3. Changing how the UK list is parsed, matched, or stored. UK exclusives stay in `releases.json`.
- NG4. Per-market event dates. A season keeps one `date`.
- NG5. Adapters for Australia, Italy, or any market other than Germany and Canada. (Canada added 2026-12-29, section 4.3.1.)

---

## 3. Personas and user stories

**Jonas, Berlin.** Shops Record Store Day at two Berlin stores. Uses the German list, in English or German. Has never opened the app.

**Alex, Portland.** The existing PRD persona. Shops the US list and likes to see what other countries got.

**Todd, maintainer.** Runs the pipeline from GitHub Actions and fixes bad matches by editing an overrides file.

| ID | Story | Acceptance criteria |
|---|---|---|
| US-1 | As Jonas, I want Browse to show the German list when I first open the app so that I only plan for records my stores can stock. | Device region `DE`, `AT`, or `CH` selects market `de` on first launch. Browse's default scope shows every release whose markets include `de`, and no others. |
| US-2 | As Jonas, I want to know when a drop has no German list so that I don't trust the wrong list. | For a season that doesn't cover `de`, Browse shows the US list and a one-line notice naming Germany. |
| US-3 | As Alex, I want to browse what other countries got so that I can hunt imports later. | The "Other regions" scope shows every release from every market. Each release Alex can't buy locally carries a badge naming where it is sold. |
| US-4 | As Alex, I want my app to keep working exactly as before so that an update doesn't change my list. | With market `us`, Browse's default scope shows the same releases, in the same order, as contract v3 for the same season. |
| US-5 | As Todd, I want to add a market's list with one workflow run so that a new country takes minutes. | `ingest-market` with a season id, a market code, and a list URL merges the list, writes a match report to the step summary, and commits. |
| US-6 | As Todd, I want to correct a wrong match without code so that one bad row doesn't block a publish. | Editing `releases/<season>/markets/<code>-overrides.json` and re-running `ingest-market` with no URL re-merges the saved list with the fix applied. |

---

## 4. Functional requirements

Terms used below:

- **Core markets:** `us` and `uk`. Their releases live in `releases.json`.
- **Extra market:** any other market code.
- **v4 season:** a season whose season object has a `markets` array.
- **Extras:** releases sold in no core market. They live in `extras.json`.

### 4.1 Data contract (wax-wishlist-data)

- **FR-001.** The repo shall hold a `markets.json` file at its root, shaped as section 6.1 defines, listing every market the pipeline can publish.
- **FR-002.** `markets.json` shall always contain the entries `us` and `uk`. `uk` shall list the countries `GB`, `IM`, `JE`, `GG`, and `IE`. Ireland is new (OQ-4): shipped clients keep sending it to `us`.
- **FR-003.** A country code shall appear in at most one market's `countries` array. `validate.ts` shall fail when a country appears in two.
- **FR-004.** A season object (in `current.json` and `seasons.json`) shall gain two optional fields: `markets` (array of market codes) and `extrasUrl` (absolute URL). Both are present, or both are absent.
  - A third, `basedOn` (market code to core market code, never empty), is present only when a market's list that season is a core market's list plus its own extras. See FR-048.
- **FR-005.** The pipeline shall write `markets` and `extrasUrl` on a season only when at least one extra market's list is merged into it. A season with only US and UK lists stays a v3 season, byte-identical to today.
- **FR-006.** A v4 season's `markets` array shall contain `us`, shall contain `uk` when `releases/<season>/uk.json` exists, and shall contain every merged extra market. Order: `us`, `uk`, then the rest alphabetically.
- **FR-007.** A release object shall gain one optional field, `markets` (array of market codes, at least one). In a v4 season every release in `releases.json` and in `extras.json` shall carry it.
- **FR-008.** The pipeline shall never write a code other than `us` or `uk` into `regions`, in any file.
- **FR-009.** For every release in a v4 season's `releases.json`, the core codes in `markets` shall equal `regions` when `regions` is present, and shall equal `["us"]` when `regions` is absent.
- **FR-010.** `releases/<season>/extras.json` shall be an array of release objects. Each shall have a `markets` array holding no core code, shall have no `regions` key, and shall have `category` `exclusive` or `not-exclusive` (FR-043), `quantity` `null`, and `upc` `null`.
- **FR-011.** Release ids shall be unique across `releases.json` and `extras.json` within a season.
- **FR-012.** An extra's id shall be `slugify(artist + " " + title)`. When that id exists in either file, the pipeline shall append `-<market code>` of the first market that lists it, then `-2`, `-3`, and so on until the id is unique.
- **FR-013.** The pipeline shall keep an extra's id stable across re-merges by recording each market row key and the id it produced in `releases/<season>/markets/<code>.json`, and reusing that id while the row still produces an extra. A row key holds the format, so a corrected format makes a new key. When a revision replaces a row with one of the same artist and title, the new row shall take over the old row's id and its overrides (FR-029); with several formats of one title, the same kind of disc comes first. A corrected artist or title still makes a new id, as it does on the US and UK lists.
- **FR-014.** The pipeline shall store an extra's cover as `releases/<season>/art/<id>.jpg`, the same directory and naming as every release, so `artBaseUrl` serves both files.
- **FR-015.** Any change to `extras.json`, or to any `markets` value, shall stamp `contentUpdatedAt` in `current.json` when the season is the current season.
- **FR-016.** `scripts/types.ts` shall define Zod schemas for every shape in section 6, and `ReleaseSchema`, `SeasonSchema`, and `CurrentSeasonSchema` shall stay `.strict()`.
- **FR-017.** `scripts/validate.ts` shall check FR-003 and FR-006 through FR-011 for every season, and shall also fail when a `markets` array on a release holds a code missing from the season's `markets` or from `markets.json`.

### 4.2 Pipeline (wax-wishlist-data)

- **FR-020.** `scripts/markets/adapter.ts` shall define the `MarketAdapter` interface from section 6.6. Each extra market has one adapter under `scripts/markets/<code>/`.
- **FR-021.** `scripts/markets/merge.ts` shall match each market row against, in order: the season's `releases.json` releases, then the existing extras. It shall reuse the artist, title, and format scoring that `scripts/uk/merge.ts` uses, by exporting that scoring from `uk/merge.ts` without changing its results. Matching is one-to-one.
  - Two titles whose volume, part or disc numbers differ shall never match, whether written as digits, Roman numerals or words ("Vol. 4" and "Volume Three"). When only one title has such a number, the pair may match but shall be listed among the matches to check. `scripts/uk/numbers.ts`; it applies to the UK list too.
- **FR-022.** A row that matches no release shall become a new extra, built from the row's artist (written the US way via `displayArtist`), title, label, format, description, and cover.
- **FR-023.** `scripts/markets/stamp.ts` shall compute every release's `markets` as: its core codes (FR-009), plus every extra market with a row matched to it. It shall write codes in the order `us`, `uk`, then alphabetical.
- **FR-024.** When no extra market is merged into a season, `stamp.ts` shall remove `markets` from every release and remove `markets` and `extrasUrl` from the season, restoring a v3 season.
- **FR-025.** `scripts/ingest-market.ts` shall run as `pnpm tsx scripts/ingest-market.ts <season-id> <market-code> [list-url] [--dry-run]`. With a URL it fetches, parses, saves, and merges the list. Without a URL it re-merges the saved `markets/<code>.json`.
- **FR-026.** With `--dry-run`, `ingest-market.ts` shall write no file and shall print the match report.
- **FR-027.** `ingest-market.ts` shall refuse to merge, and exit non-zero, when the season has no `releases.json`, when the parsed list has fewer rows than the adapter's `minRows`, or when the share of rows matching `releases.json` is below the adapter's `minMatchShare`. The last case throws `MarketListMismatchError`, as `UkListMismatchError` does today.
  - Once a list is saved, it shall also refuse a new version that drops more than 15% of the saved rows (`MarketRevisionError`), the US gate's limit. Rows are compared by artist and title, so corrected formats don't count. `--allow-removals`, and the workflow's `allow-removals` input, turn this off for one run; the watcher never does.
- **FR-028.** The match report shall list: row count, matched count, new extras, rows skipped and why, rows marked not exclusive (matched and extra), and the matches to check, chosen by the same rule `formatUkReport` uses for the UK report. The workflow shall append it to the GitHub step summary.
- **FR-029.** `releases/<season>/markets/<code>-overrides.json` shall support three keys: `match` (row key to release id), `marketOnly` (row keys forced to be extras), and `skip` (row keys dropped). An override whose row had its format corrected shall keep applying to that row: `markets/<code>.json` records the row's new key in `renamed`, and the report lists it. The pipeline never edits the overrides file.
- **FR-030.** `scripts/fill-markets.ts` shall look up what extras lack: Discogs ids, then the covers their lists link, then Discogs and MusicBrainz covers for the rest. It never replaces existing art, except from `manual-art/`. It is separate from the merge, so a list is published before the slow part:
  - The workflows shall commit the merged list first, then run it with a 30-minute limit and commit what it found. The next daily run does the rest, and retries what wasn't found, until 30 days after the event.
  - A list's cover that fails to download shall be tried three times at most: at once, 3 days later, and 10 days after that. `releases/<season>/markets/cover-log.json` remembers failures, and which market each saved cover came from. This holds for every market. Before 2026-12-29 every failure was repeated daily.
  - It shall ask a market's site for nothing while that market's switch is off.
  - It shall read and write extras only. It leaves out the recordstoreday.com art sources, whose pictures are of US releases, and doesn't write `art-candidates.json`.
- **FR-031.** Every step that rewrites `releases.json` (`ingest.ts`, the `watch-rsd` publish, `ingest-uk.ts`, and the daily refresh) shall re-apply every saved `markets/<code>.json` afterward, in alphabetical order of market code, so a US or UK revision never drops markets data.
- **FR-032.** The gate, the site repair, and the recordstoreday.com daily refresh shall never read or write `extras.json` rows, as they already skip UK exclusives.
- **FR-033.** `.github/workflows/ingest-market.yml` shall expose `workflow_dispatch` inputs `season-id`, `market`, `listUrl` (optional), and `allow-removals` (off by default, FR-027), and shall share the `refresh-art` concurrency group.
- **FR-034.** `scripts/watch-markets.ts` shall run daily as the `markets` job of `.github/workflows/watch-uk.yml` (15:00 UTC), after the UK job and whether or not that worked. For the upcoming season and each adapter, the watcher calls `discover`, and merges when the list URL, ETag or rows differ from the saved `markets/<code>.json`.
  - It is not a workflow of its own: a third schedule in the `refresh-art` concurrency group could cancel a waiting UK or refresh run.
  - Its failure shall not stop or fail the UK job or the run. A failure the watcher can't report itself (install, validate, push, timeout) opens one issue, `watch-markets: the job failed`, which the next clean run closes.
  - The repository variable `WATCH_MARKETS`, set to `off`, stops this job alone.
  - Every job that commits data shall check out the tip of its branch, not the commit it was triggered at.
- **FR-035.** `watch-markets` shall exit quietly when the season's US list isn't published, when `discover` finds no list, or on `MarketListMismatchError`.
  - The last two are failures once a list has been merged for the season, and from 30 days before the event: a block page, a redesign or a moved address looks the same as a list that isn't up yet. A season `discover` never looks for (`manual`) is always quiet.
  - Text from a list or page shall not be live in an issue: the issue client breaks every mention, link and reference in the body (`inert` in `scripts/watch/issues.ts`).
  - A failure shall change no saved data and shall open one issue per season and market, titled `watch-markets: could not merge the <code> list for <season>`. No second one opens while it is open, and the next clean run closes it.
- **FR-036.** `scripts/bundle-season.ts` shall copy `extras.json` (when present) and `markets.json` into the app bundle output beside `releases.json`.
- **FR-037.** The repo shall publish `docs/samples/2026-april-with-de/` holding a real merged `releases.json`, `extras.json`, and season object for 2026 April with the German list, for the apps to use as a test fixture. The live `releases/2026-april/` files are not modified by this step.

### 4.3 Germany adapter (wax-wishlist-data)

- **FR-040.** `scripts/markets/de/parse.ts` shall parse the release table on recordstoredaygermany.de, whose columns are, in order: `COVER`, `INTERPRET:IN`, `TITEL`, `INFO`, `FORMAT`, `INHALT`, `LABEL`, `GENRE`, `RELEASE`, `VERTRIEB`.
- **FR-041.** The parser shall map `INTERPRET:IN` to `artist`, `TITEL` to `title`, `INFO` to `description`, `FORMAT` to `format`, `LABEL` to `label`, `GENRE` to `genre`, and the `COVER` image `src` to `coverUrl`. An empty `COVER` cell yields no `coverUrl`.
- **FR-042.** The parser shall use no HTML library. It follows the convention in `scripts/watch/bucket.ts`: a small parser for a fixed schema, tested against a frozen fixture of the 2026 page.
- **FR-043.** The parser shall keep a row whose `FORMAT` contains `Not RSD exclusive` (any case), set `notExclusive` on it, and remove the marker from the published format. (Changed 2026-12-29; it used to drop the row.)
  - A marked row that matches a release in `releases.json` is matched like any other. That release's `category` doesn't change.
  - An unmatched marked row becomes an extra with `category` `not-exclusive`. When several extra markets sell an extra, it is `not-exclusive` only if all of them mark it.
  - `not-exclusive` shall never appear in `releases.json`. `ReleaseSchema` refuses it, so neither a write nor `validate.ts` lets it through. `ExtraSchema` allows only `exclusive` and `not-exclusive`.
  - The marker is not part of the row key. A revision that adds or drops it changes the extra's `category` and stamps `contentUpdatedAt` (FR-015), and keeps the extra's id, cover and Discogs id.
  - **The 1.5 apps** shall show no category label for `not-exclusive`, or for any other category they don't know: no "Not exclusive" text, no new translation. The release's label, format, description and "Sold in" row stand on their own. It is left out when the category filter is set to Exclusive or Small Run. iOS 1.4 already behaves this way (`categoryValue` is nil); Android 1.4 prints an unknown category as it stands (`ReleaseMappings.category`), so Android 1.5 needs the change.
- **FR-044.** The parser shall remove bracketed tags matching `[RSD <year> EX]` from `title`, and shall remove the phrase `ex-US ONLY` (any case) from `format`.
- **FR-045.** The parser shall rewrite formats to the US list's conventions: straight inch marks (`12"`), and `2xLP` style disc counts. The disc count comes from `INHALT` when `FORMAT` has none, except on a record whose own title or description calls it an EP or single and mentions no second disc.
- **FR-046.** The Germany adapter shall set `minRows` to 50. Its `minMatchShare` is 0.3 (OQ-2).
- **FR-047.** `markets.json` shall list market `de` with countries `DE`, `AT`, `CH`, in that order.

### 4.3.1 A list based on another, and the Canada adapter (added 2026-12-29)

Record Store Day Canada publishes a full list in April. For Black Friday it lists only its own titles (17 in 2026) and sends people to the US list for the rest.

- **FR-048.** A market's list may be **based on** a core market for one season: `basedOn: "us"` in `releases/<season>/markets/<code>.json`, set by its adapter.
  - Every release sold in that core market shall get the market's code in `markets`, whether or not the list has a row for it. Rows are matched, and unmatched rows become extras, as for any list. So a release's `markets` is complete, and an app needs no rule for these lists to show the right records.
  - The season object shall say so in `basedOn`: `{ "ca": "us" }`. It is the apps' cue for the notice in FR-058a, and nothing else.
  - `validate.ts` shall fail when the season's `basedOn` differs from the saved lists', or when a release of the core market lacks the based market's code.
- **FR-049.** `scripts/markets/ca/` shall read recordstoredaycanada.ca: `/record-store-day/<year>` for April and `/black-friday/<year>` for Black Friday. The page gives artist, title, format and cover; the PDF it links gives the label.
  - It shall make one request a day, and a second for the PDF only when the page's records differ from the saved ones or some have no label. It shall never open a record's own page, nor read or keep a description.
  - It shall throw, which opens an issue and changes nothing, when the page doesn't name its own address, doesn't say how many records it shows, shows another number of them, prints them without artist, title or format, drops its PDF link, links a PDF the script can't use (another site's, or an address with a space or line break in it), or links one without 80% of its records. A relative, `www` or `?v=2` link on their own site is fine.
  - `minRows` is 100 in April and 3 on Black Friday. `minMatchShare` is 0.3 in April. On Black Friday it is 0, since that page may show nothing the US has; the page's address says which event it is. A Black Friday page with more than 60 records is refused as a full list (OQ-8).
  - Its covers shall be used only for extras that no other source has a cover for (`coversAreLastResort`).
  - Nothing shall request its site, by schedule or by hand, unless the repository variable `WATCH_CANADA` is `on`.
- **FR-049a.** When several extra markets sell an extra, it shall be printed as the first list that describes it prints it, else as the first list does. Canada's list has no descriptions and barer formats, so adding it changes nothing a German shopper sees.

### 4.4 Both apps

- **FR-050.** The app shall decode `markets` on a release as an optional string array, and `markets` and `extrasUrl` on a season as optional values. An unknown or malformed value in these fields shall never fail decoding of the list.
- **FR-051.** The app shall hold a markets registry: the bundled `markets.json` on first launch, replaced by the remote copy on each successful update check. A failed fetch keeps the stored copy.
- **FR-052.** When a season has `extrasUrl`, the app shall fetch `releasesUrl` and `extrasUrl` and store the union as the season's releases.
- **FR-053.** When either fetch fails, the app shall change nothing for that season: it adds, updates, and deletes no release, and it keeps the stored `contentUpdatedAt`. The app shows the existing failure message where the user started the action, and the silent daily check fails silently.
- **FR-054.** The app shall compute a release's **effective markets** as: the lowercased, trimmed `markets` codes when `markets` is present and non-empty; otherwise the result of that platform's current v3 rule (`ShoppingRegion.effective` with `hasRegionData` on iOS, `RegionRules.effectiveRegions` on Android), unchanged.
- **FR-055.** The app shall treat a season as **covering** market `M` as follows. v4 season: `M` is in the season's `markets`. v3 season: `us` is always covered, `uk` is covered when any release in the season has `regions`, and no other market is covered.
- **FR-056.** The **active market** for a season shall be the user's chosen market when the season covers it, and `us` otherwise. Browse filtering, badges, counts, and empty states shall all use the active market.
- **FR-057.** Browse shall keep three scopes, with these rules for active market `M`: "Available here" (default) shows releases whose effective markets include `M`; "Only here" shows releases whose effective markets equal `{M}`; "Other regions" shows every release.
- **FR-058.** When a season doesn't cover the user's chosen market, Browse shall show a one-line notice above the list: "No {market name} list for this drop. Showing the US list." The notice is not dismissible and disappears when the season covers the market.
- **FR-058a.** When the season's `basedOn` has the active market, Browse shall show a one-line notice in the same place: “Not every record reaches {country name}. Ask your store.” One localized string with a placeholder, as FR-058. An app that doesn't know `basedOn` shows the right records without the notice.
- **FR-059.** A release whose effective markets exclude the active market shall carry a region badge wherever a badge shows today: Browse, release details, the Wishlist, Day-of Mode, and PDF exports.
- **FR-060.** The badge text shall come from one localized format string with one placeholder (English: "%@ only"). The placeholder is the release's effective market codes, uppercased, in season order, joined by ", ". With more than two codes it is the first two, then " +N". Examples: "UK only", "DE only", "DE, AU only", "DE, AU +1 only".
- **FR-061.** Both apps shall remove the strings "UK exclusive" and "US only" in favor of FR-060.
- **FR-062.** Release details shall gain a "Sold in" row listing the full name of every effective market, in season order. The app hides the row for a release in a v3 season with no `regions`.
- **FR-063.** The app shall build a market's display name from the platform's localized country names for its `countries`: one country shows that name; several show the names joined by the locale's list formatter ("Germany, Austria, and Switzerland"). The app ships no per-market strings.
- **FR-064.** Market `uk` shall display as the localized name of `GB` only, and market `us` as the localized name of `US`, matching today's Settings labels.
- **FR-065.** Settings' "Shopping in" control shall list every market in the registry, sorted by display name in the device locale. Choosing one updates Browse immediately, as today.
- **FR-066.** On first launch the app shall pick the market whose `countries` contains the device region code, and `us` when none does. It stores the choice once, as today, so later travel doesn't move it.
- **FR-067.** An existing install shall keep its stored choice. The stored values `us` and `uk` are already valid market codes. The storage keys don't change (`settings.shoppingRegion` on iOS, `shopping_region` on Android).
- **FR-068.** When the stored market code is missing from the registry, the app shall use `us` for filtering and leave the stored value untouched.
- **FR-069.** The Wishlist shall never drop or hide a release because of its markets.
- **FR-070.** Search shall match across every release in the current scope, including extras.
- **FR-071.** The first launch after upgrading shall refetch the current season once, even when `contentUpdatedAt` is unchanged, so markets data arrives without waiting for a feed update. The refetch keeps every wishlist item and Day-of outcome.
- **FR-072.** The bundled seed shall include `markets.json`, and `extras.json` when the seed season has one. First launch stays fully populated with no network call.

### 4.5 iOS only

- **FR-080.** `ShoppingRegion` shall become a struct wrapping a market code, built from the registry, replacing the two-case enum. `RegionScope` keeps its three cases.
- **FR-081.** `Release` (SwiftData) shall gain `markets: [String]?`. `Season` shall gain `markets: [String]?` and `extrasUrlString: String?`. All three are optional so SwiftData migrates them without a custom migration.
- **FR-082.** `SeasonCatalogFetching` shall gain `fetchExtras(for:)`. The downloader calls `ReleaseStore.upsert` once with the union of both lists, so the store deletes rows missing from both and keeps rows in either.
- **FR-083.** `WidgetSnapshotBuilder` shall use the active market (FR-056) for every count it writes.
- **FR-084.** `DataEndpoints` shall gain the `markets.json` URL. The forbidden-strings CI check stays green: no market source host appears in user-visible strings.

### 4.6 Android only

- **FR-090.** `Region` shall become a value class wrapping a market code, built from the registry, replacing the two-entry enum. `RegionRules` keeps its function names and gains the registry as a parameter.
- **FR-091.** The Room database shall move to version 4 with a migration that runs: `ALTER TABLE releases ADD COLUMN markets TEXT`, `ALTER TABLE seasons ADD COLUMN markets TEXT`, `ALTER TABLE seasons ADD COLUMN extrasUrl TEXT`, and clears `contentUpdatedAt` on every season row (the v3 migration's pattern, satisfying FR-071).
- **FR-092.** The build shall export `app/schemas/.../4.json`, and `MigrationTest` shall cover 3 to 4 with a wishlist row and an outcome that both survive.
- **FR-093.** `WaxWishlistRepository.upsertSeasonAndReleases` shall take the union of both lists and run its delete and insert in one transaction, so FR-053 holds.
- **FR-094.** `scripts/sync_localizations_from_ios.py` shall bring in the new strings (FR-058, FR-060, FR-062) from iOS. `scripts/write_region_strings.py` shall stop writing the two removed strings.

### 4.7 Edge cases, stated once

- **FR-100.** A v4 season with an empty `extras.json` (`[]`) is valid. The apps treat it as no extras.
- **FR-101.** A release with `markets` present but empty is invalid. `validate.ts` rejects it. The apps treat it as `markets` absent (FR-054).
- **FR-102.** Past seasons stay read-only. A past season that later gains a market list is refetched only when the user opens "Check for Updates" on it, as today.
- **FR-103.** When "Available here" yields zero releases, Browse shows the existing empty state with its "Other regions" action.

---

## 5. Technical requirements

⚠️ DEVIATION: this feature extends three existing codebases. The skill's default stack (Vue, Vuetify, CDK, Bedrock) doesn't apply. Each repo keeps its current stack and its pinned versions. No dependency is added or upgraded.

Versions below were read from the repos on 2026-12-28. They weren't looked up against registries, because nothing is being upgraded.

| Repo | Stack | Pinned today |
|---|---|---|
| wax-wishlist-data | Node, pnpm, TypeScript (strict), Zod, Vitest, ESLint, Prettier | Node >= 24, pnpm 10.33.0, TypeScript 5.7.2, Zod 3.23.8, Vitest 2.1.8, ESLint 8.57.1 |
| wax-wishlist-ios | Swift 6 strict concurrency, SwiftUI, SwiftData, Swift Testing, SwiftLint, Tuist | iOS 26 minimum, app version 1.4.0 |
| wax-wishlist-android | Kotlin, Jetpack Compose, Room, kotlinx.serialization, OkHttp | AGP 9.4.1, Gradle 9.6.0, app 1.4.0 (versionCode 8) |

- TypeScript stays at 5.7.2. Moving to a newer major is out of scope here.
- New pipeline code makes no LLM calls.
- Target app versions: iOS 1.5.0 and Android 1.5.0 (versionCode 9).

---

## 6. Data model

### 6.1 `markets.json` (new, repo root)

```json
{
  "version": 1,
  "markets": [
    { "code": "us", "countries": ["US"] },
    { "code": "uk", "countries": ["GB", "IM", "JE", "GG", "IE"] },
    { "code": "de", "countries": ["DE", "AT", "CH"] },
    { "code": "ca", "countries": ["CA"] }
  ]
}
```

```ts
export const MarketCodeSchema = z.string().regex(/^[a-z]{2,3}$/)

export const MarketSchema = z
  .object({
    code: MarketCodeSchema,
    /** ISO 3166-1 alpha-2, uppercase. The first is the market's primary country. */
    countries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1),
  })
  .strict()

export const MarketsRegistrySchema = z
  .object({ version: z.literal(1), markets: z.array(MarketSchema).min(2) })
  .strict()
```

Served at `https://raw.githubusercontent.com/mrballistic/wax-wishlist-data/main/markets.json`.

### 6.2 Season object (`current.json`, `seasons.json`)

```jsonc
{
  "id": "2027-april",
  "label": "April Drop 2027",
  "date": "2027-04-17",
  "status": "upcoming",
  "releasesUrl": "https://.../releases/2027-april/releases.json",
  "artBaseUrl": "https://.../releases/2027-april/art/",
  "contentUpdatedAt": "2027-02-10T15:31:02.000Z", // current.json only
  "markets": ["us", "uk", "de"],                    // new, optional
  "extrasUrl": "https://.../releases/2027-april/extras.json", // new, optional
  "basedOn": { "ca": "us" }                          // new, optional: Black Friday only (FR-048)
}
```

### 6.3 Release object

```jsonc
// In releases.json: on a core list, so `regions` is unchanged from v3.
{ "id": "a-ha-analogue", "...": "...", "regions": ["us", "uk"], "markets": ["us", "uk", "de"] }

// In releases.json: a UK exclusive that Germany also got.
{ "id": "the-coral-butterfly-house", "...": "...", "regions": ["uk"], "markets": ["uk", "de"] }

// In extras.json: sold in no core market. No `regions` key.
{ "id": "die-sterne-posen", "...": "...", "category": "exclusive", "quantity": null, "upc": null, "markets": ["de"] }
```

```ts
// Added to ReleaseSchema:
markets: z.array(MarketCodeSchema).min(1).optional(),
```

### 6.4 What each client version reads

| Client | `releases.json` | `regions` | `markets` | `extras.json` | Result |
|---|---|---|---|---|---|
| iOS and Android 1.4.0 and earlier | yes | yes | ignored (unknown key) | never fetched | Identical to today |
| iOS and Android 1.5.0, v3 season | yes | yes | absent | none | Identical to 1.4.0 |
| iOS and Android 1.5.0, v4 season | yes | fallback only | yes | yes | Markets behavior |

### 6.5 Per-season pipeline files

| File | Purpose |
|---|---|
| `releases/<season>/extras.json` | Published. Releases sold in no core market. |
| `releases/<season>/markets/<code>.json` | Pipeline state. The parsed list, its source URL and ETag, and the row-key-to-id map and moved override keys (FR-013, FR-029). Not read by the apps. |
| `releases/<season>/markets/<code>-overrides.json` | Optional hand fixes (FR-029). |

```ts
export const MarketRowSchema = z
  .object({
    artist: z.string().min(1),
    title: z.string().min(1),
    label: z.string(),
    format: z.string().min(1),
    description: z.string().optional(),
    genre: z.string().optional(),
    coverUrl: z.string().url().optional(),
    /** The organizer lists it but says it isn't an exclusive (FR-043). */
    notExclusive: z.literal(true).optional(),
  })
  .strict()

export const MarketListSchema = z
  .object({
    market: MarketCodeSchema,
    sourceUrl: z.string().url(),
    etag: z.string().min(1).optional(),
    fetchedAt: z.string().datetime(),
    /** The core market whose list this one adds to (FR-048). */
    basedOn: z.enum(['us', 'uk']).optional(),
    rows: z.array(MarketRowSchema).min(1),
    /** Row key → extras id, so ids survive re-merges. */
    ids: z.record(z.string().min(1)).default({}),
    /** Key in the overrides file → that row's key now, after a corrected format. */
    renamed: z.record(z.string().min(1)).optional(),
  })
  .strict()

export const MarketOverridesSchema = z
  .object({
    match: z.record(z.string().min(1)).default({}),
    marketOnly: z.array(z.string().min(1)).default([]),
    skip: z.array(z.string().min(1)).default([]),
  })
  .strict()
```

`genre` is captured in `markets/<code>.json` and not published. Publishing it is a separate backlog item.

### 6.6 Adapter interface

```ts
export interface MarketListLink {
  url: string
  etag?: string
  /** The list itself, when discover had to download it, so a run fetches it once. */
  body?: Buffer
}

export interface MarketListMissing {
  missing: string
  /** This season's list can't be found by itself, only merged by hand. */
  manual?: true
}

export interface ParsedMarketList {
  rows: MarketRow[]
  /** Rows left out on purpose, and why (FR-028). */
  skipped: { row: string; reason: string }[]
}

export interface MarketAdapter {
  code: string
  /** Fewer parsed rows than this means the parse failed. */
  minRows: number
  /** Share of rows that must match releases.json, or the list is another event's. */
  minMatchShare: number
  /** The list for this season, or why there is none to read. */
  discover(seasonId: string, fetchImpl?: typeof fetch): Promise<MarketListLink | MarketListMissing>
  /** `context`: the season, the rows saved last time, and a way to fetch a second file. */
  parse(body: Buffer, context: ParseContext): Promise<ParsedMarketList>
  /** This season's minRows, minMatchShare, maxRows and basedOn, where they differ. */
  rules?(seasonId: string): SeasonRules
  /** Nothing is fetched from its site unless this repository variable is `on`. */
  optIn?: string
  coversAreLastResort?: true
}
```

### 6.7 External sources

| Source | Access | Notes |
|---|---|---|
| recordstoredaygermany.de release list | Anonymous HTTPS GET of an HTML page | The 2026 list is a ten-column table with a "Stand" (as-of) date and a linked PDF. Fetch at most once per watcher run, 60-second timeout, as `ingest-uk.ts` does. |
| recordstoredaycanada.ca list page and its PDF | Anonymous HTTPS GET, with permission (`docs/markets.md`) | One or two requests a day. The site asks AI crawlers to keep out: only the importer fetches it. Work from saved copies (`--save`, `--from`). |

---

## 7. UI and UX notes

- **No new screens.** Every change lands on a surface that exists: the Settings market picker, the Browse scope filter and notice, the region badge, and one new details row.
- **Settings.** "Shopping in" changes from a two-option control to a list. On iOS use a `Picker` in a navigation link row. On Android use a single-choice dialog. Both show the current market's name in the row.
- **Browse notice (FR-058).** One line of secondary text directly above the list, below the search field and filter controls. No icon, no accent color. It is information, not a warning.
- **Badge (FR-060).** Keeps today's component and Region Indigo tint (`TintedBadge` on iOS, `RegionBadge` on Android). Only the text changes. Text must stay on one line at the largest Dynamic Type and font-scale settings; the "+N" rule is what guarantees this.
- **Details "Sold in" row (FR-062).** A new row in the existing metadata block, after "Pressing". Full market names wrap onto further lines.
- **Loading and errors.** No new states. The extras fetch rides inside the existing season download and refresh, with its existing progress and failure messages (FR-053).
- **Copy rules.** The existing compliance rules hold: no event trademarks as branding, and no mention of any data source or host.

---

## 8. CI and quality gates

Each repo's existing CI must stay green. Nothing below is new tooling.

1. **Linting.** `pnpm lint` passes with zero errors in `wax-wishlist-data`. SwiftLint passes with zero warnings in `wax-wishlist-ios`. `android-ci.yml`'s lint step passes in `wax-wishlist-android`.
2. **Tests and coverage.** 100% of tests pass in all three repos. New pipeline modules under `scripts/markets/` reach at least 80% line coverage (`pnpm test --coverage`). New business logic on iOS (effective markets, coverage, active market, badge text) reaches 80% under Swift Testing. Android adds unit tests for the same four rules plus `MigrationTest` 3 to 4.
3. **Type checks.** `pnpm typecheck` (`tsc --noEmit`, strict) passes. Swift builds with `SWIFT_STRICT_CONCURRENCY = complete` and zero warnings.
4. **GitHub Actions.** `validate.yml` runs lint, typecheck, tests, and `pnpm validate` on every push and pull request. The new workflow `ingest-market.yml` and the `markets` job in `watch-uk.yml` are added. `tests/workflows.test.ts` checks how they are arranged. `ios-ci.yml` and `android-ci.yml` run unchanged.
5. **Bedrock inference profiles.** Not applicable: this feature adds no LLM call. The existing extractor in `scripts/extract/claude.ts` is untouched.

Required test fixtures:

- `tests/fixtures/markets/de-2026.html`: the frozen 2026 German list page.
- `docs/samples/2026-april-with-de/`: the real merged output (FR-037), copied into each app's test resources as the UK sample was.

Required contract tests in `wax-wishlist-data`:

- A v4 season's `releases.json`, with every `markets` key deleted, deep-equals the same season built with no extra market. This proves G2.
- `stamp.ts` followed by removing all market lists restores the v3 files byte for byte (FR-024).

---

## 9. Rollout

1. **Data repo, dormant.** Merge schemas, `markets.json`, `scripts/markets/`, the Germany adapter, the `ingest-market` workflow, and the `markets` job in `watch-uk`. No season carries markets data yet. Shipped clients see no change.
2. **Fixture.** Run `ingest-market` with `--dry-run` against 2026 April and the 2026 German list. Record the row count, match share, and extras count in this document's appendix, set `minMatchShare` (OQ-2), and publish the sample (FR-037).
3. **Apps.** Build iOS 1.5.0 and Android 1.5.0 against the sample. Ship both.
4. **Go live.** The watcher does this for April (below). For Black Friday, run `ingest-market` for `de` with the post's URL. Old clients are unaffected whether or not step 3 has reached them.
5. **Docs.** Copy the final contract into `docs/data-contract/markets.md` in both app repos, update `README.md` in the data repo, and update the website's "US and UK" copy.

### What happens on its own once this is on `main`

1. The `markets` job runs every day after the UK job of `watch-uk` (15:00 UTC, often hours later). While `current.json` points at a past season it merges nothing. **If `watch-uk` is disabled, nothing here runs:** check with `gh workflow view watch-uk.yml`.
2. The April 2027 US list is published, by `watch-rsd` or by the `ingest` workflow. `current.json` now points at `2027-april`.
3. From then on, each daily run asks recordstoredaygermany.de for `/exklusive-releases/releases-zum-rsd-2027/`, once.
   - If the page is missing or has no table, or the list matches under 30% of the season (another year's), it waits for the next day. From 30 days before the event it opens an issue as well.
   - If the site is down, or the list has under 50 rows or new columns, it opens an issue, changes nothing, and tries again the next day.
4. On the first run that finds a good list, **with nobody approving it**, it merges the list, validates, and pushes to `main`. That commit adds `markets` to every release, `extras.json` and `markets/de.json`, and updates `seasons.json` and `current.json`. The same job then looks up Discogs ids and covers for the extras (about 260 in 2026) for up to 30 minutes and pushes those in a second commit. Later runs do what is left.
5. Shipped apps see a newer `contentUpdatedAt`, fetch `releases.json` again, and show the same list as before. 1.5 apps show the German list.
6. It keeps checking every day through the event and merges again when a row changes. A corrected format keeps the extra's id. US, UK and daily-refresh runs keep the German data in place.
   - If the list drops more than 15% of the saved rows, or the page or its table disappears, it keeps the saved data and opens an issue. To accept a real cut, run `ingest-market` with `allow-removals`.
   - There is one open issue per problem, not one a day. It closes itself on the next clean run.
7. Until 30 days after the event, the job keeps looking for ids and covers that are still missing.

Germany's Black Friday list is never merged on its own. Canada's would be, once its switch is on.

### Canada: off until switched on

Merging this code starts nothing for Canada: the `markets` job prints `ca: not watched`. While `WATCH_CANADA` isn't `on`, no script sends Canada's site a request, for a list, a PDF or a cover: `fetchList` refuses (`scripts/markets/switches.ts`).

- **To start:** `gh variable set WATCH_CANADA --body on`. From the next daily run, Canada follows the steps above, for April and for Black Friday. `WATCH_MARKETS=off` still stops everything.
- **To stop:** `gh variable delete WATCH_CANADA`. A run already in progress keeps the old value. The list and covers already published stay. For the covers, see [If they withdraw permission](markets.md#if-they-withdraw-permission). To take the list out of a season, delete `releases/<season>/markets/ca.json` (not the folder, if Germany is in it), and run `refresh-art` for the season.
- **By hand:** `ingest-market` for `ca` with the page's address needs the switch on too (on your own machine, `WATCH_CANADA=on` in front of the command). Re-merging the saved list, and `--from`, fetch nothing and work either way.
- After a merge, the job downloads Canada's covers for the extras no other source has one for. That is on top of the one or two requests a day. Each is downloaded once. One that fails is tried again after 3 days and after 10 more, then left (FR-030).

### How to stop it

Stopping only the German job leaves US and UK work running. Don't disable `watch-uk` for this: that stops the UK list too, and a run in progress or waiting turns it back on.

- **Before it merges:** once this is on `main`, run `gh variable set WATCH_MARKETS --body off`. A `watch-uk` run already in progress or waiting may still merge, so check with `gh run list --workflow watch-uk.yml`, and let it finish or cancel it. Nothing German is then published until someone runs `ingest-market`. To resume: `gh variable delete WATCH_MARKETS`.
- **After it has merged:** set the variable first, and wait until no `watch-uk` or `ingest-market` run is in progress or waiting, or the list is merged again. Then delete `releases/2027-april/markets/` in a commit, and run the `refresh-art` workflow for `2027-april`. It removes `extras.json` and every `markets` field, which puts the season back as it was. `validate` fails on the commit in between; the refresh fixes that. The covers stay in `art/`, unused. To delete them too, run `scripts/remove-market-covers.ts de` first: it needs a file in that folder.

---

## 10. Out of scope

- Adapters for Australia, Italy, France, the Netherlands, Japan, or any market other than Germany and Canada.
- Publishing `genre`, or any filter built on it.
- Store finders, maps, opening times, or stock.
- Per-market dates, per-market labels, or a second event calendar.
- Any change to UK parsing, UK matching, `uk.json`, or `uk-overrides.json`.
- A "global wishlist" across seasons.
- Notifications of any kind.
- Moving a UK exclusive out of `releases.json`.
- Renaming `regions`, or removing it from any file.
- iCloud, Google Drive, or account sync.

---

## 11. Open questions

Answers from the data-repo build and Todd's decisions of 2026-12-28 are marked **Answer**.

- ⚠️ OPEN QUESTION OQ-1: **Where the German list lives each year.** The 2026 list is a post at `recordstoredaygermany.de/?p=14288`. The address of the 2027 list is unknown until it's posted. Until a stable entry point is confirmed, `discover` for `de` returns `null` and the first merge of each season is manual (`ingest-market` with a URL), as `ingest-uk` was before `watch-uk`.
  **Answer:** the April list has its own page each year, `/exklusive-releases/releases-zum-rsd-<year>/`, so `discover` finds it. The Black Friday list is a news post at a dated address and stays manual.
- ⚠️ OPEN QUESTION OQ-2: **Germany's `minMatchShare`.** Unmeasured. The UK value is 0.3 against a measured 74% overlap. Set it from the step 2 dry run.
  **Answer:** 0.3. The right event matched 48% (April) and 92% (Black Friday); the wrong one never more than 7%. See the appendix.
- ⚠️ OPEN QUESTION OQ-3: **Does Germany run a Black Friday list?** If not, November seasons never cover `de`, and German users get the FR-058 notice every fall. Confirm that this is the wanted behavior.
  **Answer:** yes, it does.
- ⚠️ OPEN QUESTION OQ-4: **Ireland and Canada.** The UK organizers describe their event as covering the UK and Ireland, and `IE` maps to `us` today. Adding `IE` to market `uk` is a one-line registry change that only 1.5.0 clients would see. Canada's list source is unknown, so `CA` stays on `us`.
  **Answer:** `IE` joins `uk`. `CA` has its own market since 2026-12-29 (section 4.3.1).
- ⚠️ OPEN QUESTION OQ-5: **"Not RSD exclusive" rows.** FR-043 drops them. The alternative is to publish them with a new `category` value, which shipped clients would show with no category label. Confirm the drop.
  **Answer (Todd, 2026-12-29):** include them, without calling them Exclusive. FR-043 now says how. One row of 643 in the two 2026 lists is marked, and it matches the US list.
- ⚠️ OPEN QUESTION OQ-6: **Promotion of an extra.** When a later US or UK revision adds a title that was an extra, it moves into `releases.json` under the US id. If the two ids differ, a user who wishlisted the extra loses that entry. The slug scheme is the same on both sides, so the ids usually match. This PRD accepts the gap. The fix, a `formerIds` field that clients migrate from, is a follow-up.
- ⚠️ OPEN QUESTION OQ-7: **Reuse of the German site's covers and descriptions.** The pipeline copies them into the public data repo, as it does for the UK site. Confirm the same posture applies.
  **Answer (Todd, 2026-12-29):** yes. Use the site's covers and descriptions, as for the UK site.
- ⚠️ OPEN QUESTION OQ-8: **A full Canadian Black Friday list.** Canada published about 125 to 170 Black Friday titles each year from 2020 to 2025, and 17 in 2026. If 2027's page is full again, is it Canada's list as it stands, or still the US list plus extras? Until that's decided, the importer stops and opens an issue. The first is a one-line change to `rules` in `scripts/markets/ca/index.ts`.

---

## 12. Appendix: dry run, 2026-12-29

`ingest-market --dry-run` for `de` against both 2026 seasons, from the frozen pages in `tests/fixtures/markets/` and the live `releases.json` of that day.

| | April 2026 | Black Friday 2026 |
|---|---|---|
| Rows on the list | 504 | 139 |
| Matched to the US or UK list | 240 (48%) | 128 (92%) |
| New extras | 264 | 11 |
| Rows skipped | 0 | 0 |
| Rows marked "Not RSD exclusive" | 1, matched (Pink Floyd 2CD, on the US list as an exclusive) | 0 |
| Matches the report asks to check | 4, all right (2 score under 0.8; 2 have a volume number on one side only) | 1, right (volume number on one side only) |
| Extras with no cover on the list | 2 | 0 |

April 2026 has no UK list, so its share is of the US list alone.

**Choosing `minMatchShare`.** Each German list against every other season we hold matched 2% to 7%. The lowest right answer is 48%. 0.3 sits well clear of both, and is the UK's value.

**Checked by eye.** A random sample of 50 matches (30 April, 20 Black Friday) and 51 extras (40 April, all 11 Black Friday), comparing artist, title, format, label and, for matches, both lists' descriptions. After that, every remaining row's artist and title.

| | Sample | Whole list |
|---|---|---|
| Wrong matches | 0 of 50 | 0 of 368 |
| Missed matches, April | 1 of 40 | 6 of 264 (2.3%) |
| Missed matches, Black Friday | 3 of 11 | 3 of 11 |
| Rows on the wrong side | | 6 of 504 (1.2%) and 3 of 139 (2.2%) |

A missed match shows one record twice: once from the US list without `de`, once as a German extra. In all nine the German list prints the artist or title differently (a typo, a translated title, a placeholder, another name for the same concert), and all nine are under "Possible missed matches" in the report. Loosening the matcher to catch them would risk wrong matches, which are worse, so they are left to overrides. Lucy Dacus ("tbc"), Neil Young and Bôa are likely rather than certain: artist, format and label group agree, but the titles don't settle it.

```json
// 2026-april/markets/de-overrides.json
{
  "match": {
    "alabster-deplume-dear-children-of-our-children-i-knew-cremisan-lp": "alabaster-deplume-dear-children-of-our-children-i-knew-cremisan",
    "various-artists-drum-corpse-volume-1-resistance-drums-lp": "drum-corpse-drum-corpse-volume-1-resistance-drums",
    "jon-anderson-wahr-2xlp": "jon-anderson-the-band-geeks-true",
    "lucy-dacus-tbc-7-single": "lucy-dacus-planting-tomatoes",
    "air-moon-safari-live-at-the-herodes-atticus-odeon-athenes-lp-140g-black-vinyl": "air-air-moon-safari-the-athens-concert",
    "neil-young-the-chrome-hearts-as-time-explodes-2xlp-140g-clear-vinyl": "neil-young-the-chrome-hearts-the-live-album"
  }
}
// 2026-november/markets/de-overrides.json
{
  "match": {
    "boa-duvet-walk-with-me-7": "boa-duvet-25th-anniversary-7",
    "tangerine-dream-portland-concert-april-20th-1977-2xlp": "tangerine-dream-live-at-paramount-theatre-portland-or-1977",
    "tangerine-dream-portland-concert-april-20th-1977-2xcd": "tangerine-dream-live-at-paramount-theatre-portland-or-1977-2"
  }
}
```

**Second formats.** Matching is one-to-one, so a CD whose LP is on the US list becomes an extra when the US list has no CD (Alcatrazz in April; Archive and Grateful Dead on Black Friday). That is right: only Germany sells that CD.

---

## 13. Appendix: Canada dry run, 2026-12-29

`ingest-market --dry-run` for `ca` against both 2026 seasons, from pages the importer fetched that day and the live `releases.json`.

| | April 2026 | Black Friday 2026 |
|---|---|---|
| Records on the page | 282 | 17 |
| Matched to the US or UK list | 235 (83%) | 10 (6 on the US list, 4 UK exclusives) |
| New extras | 47 | 7 |
| In the PDF but not on the page | 2 | 0 |
| Matches the report asks to check | 1, right | 0 |
| Without a label | 6, of which 4 extras | 0 |
| Sold in Canada in all | 282 | 197: 186 US, 4 UK, 7 extras |

Against the wrong event, April's list matched 2% to 3%, so `minMatchShare` is 0.3 like the others.

**Wrong matches: 0 of 245.** Three checks:

1. In 228, artist and title are the same on both lists once case and punctuation are ignored. The other 17 were read one by one: suffixes ("Zoetrope LP", "(35th Anniversary)"), typos, and "Krishna" for "Krsna".
2. A second score (word overlap of artist and title together, with CD kept apart from vinyl) picked the same release for all 245, including the four titles sold as both CD and LP.
3. Where the two lists' labels differ, it is mostly a distributor, a parent or a sister label (Warner Music for Atlantic). None points to another record.

**Missed matches: probably 3 of 47 in April, 0 of 7 on Black Friday.** All three are under "Possible missed matches" in the report. Judas Priest is close to certain. Neil Young and Lucy Dacus ("New Song" was a placeholder) are likely, and Germany's list has the same two. Left unmatched, each shows twice.

```json
// 2026-april/markets/ca-overrides.json
{
  "match": {
    "judas-priest-live-in-la-lp": "judas-priest-live-in-los-angeles-90",
    "neil-young-the-chrome-hearts-as-time-explodes-2xlp-clear-vinyl": "neil-young-the-chrome-hearts-the-live-album",
    "lucy-dacus-new-song-7": "lucy-dacus-planting-tomatoes"
  }
}
```

**With Germany's April list as well:** 36 of Canada's 47 extras are also German extras. All 36 pairs were read, and all are right.
