# Markets (data contract v4)

Status: built, dormant. No season has an extra market merged, so nothing the
apps download has changed. Spec: [`FEATURE_PRD_markets.md`](FEATURE_PRD_markets.md),
which also has the [dry-run results](FEATURE_PRD_markets.md#12-appendix-dry-run-2026-12-29).
It extends [`uk-regions.md`](uk-regions.md) (contract v3), which stays in force.

## What changes in the data contract

A **market** is one country list. `us` and `uk` are the core markets: their
releases are in `releases.json`, as before. Any other market is an **extra
market**, and what only extra markets sell goes in a second file,
`extras.json`, which shipped apps never fetch.

| Where | Field | Meaning |
|---|---|---|
| `markets.json` (repo root) | | Every market, with the countries it serves. The first country is the primary one. |
| Season object | `markets` | Markets this season covers: `us`, `uk`, then the rest alphabetically. |
| Season object | `extrasUrl` | URL of `extras.json`. Present exactly when `markets` is. |
| Season object | `basedOn` | `{ "ca": "us" }`: Canada's list this season is the US list plus its own extras. Absent when no list is like that. |
| Release | `markets` | Markets that sell it. On every release of a season with an extra market, on none otherwise. |

In `extras.json`, `markets` never holds a core code, there is no `regions`,
`category` is `exclusive` or `not-exclusive`, and `quantity` and `upc` are `null`. Extras have no
`rsdUrl` or `tracklist`. Ids are unique across both files, and covers are in the
same `art/` directory.

`regions` still holds only `us` and `uk`. Shipped apps read a release with an
unknown region as a US release, so a `de` there would put German records on
every US shopper's list.

**A season with no extra market keeps every byte it has today.** Removing a
season's last market list restores its files. `tests/markets/apply.test.ts`
checks both against the live season files as well as the frozen ones.

## Germany (`de`: Germany, Austria, Switzerland)

`scripts/markets/de/` reads the release table on recordstoredaygermany.de. The
list is typed in by hand from several distributors' sheets, so the parser
brings the rows to the US list's style:

- **Artist:** `BLAKEY, ART & JAZZ MESSENGERS, The` → "Art Blakey & The Jazz
  Messengers". Capitals are recased, using the spelling in the row's own
  description when it has one ("McGregor", "XTC").
- **Title:** event tags go (`[RSD 2026 EX]`, `(RSD26)`, `– RSD Exclusive 26`).
  Notes about the pressing move to the format, so "Tusk (Colored)" has the id
  another country's "Tusk" would have.
- **Format:** straight inch marks and `2xLP`. The list often prints a bare
  "LP" for a double album and the 2 in its INHALT column, so that count is used
  (it agrees with the US list on 97% of the rows they share). A record that calls
  itself an EP or single is one disc whatever the column says, unless its title
  or description mentions more.
- **Description:** as printed, in German or English.
- **"Not RSD exclusive":** the marker comes out of the format and is kept as
  `notExclusive` on the saved row. See below.

The April list has a predictable address, so the watcher finds it. The Black
Friday list is a news post at a dated address: merge it with its URL.

The site sends no ETag. The watcher compares the parsed rows with the saved
ones instead, in one page request a day.

## Canada (`ca`)

`scripts/markets/ca/` reads recordstoredaycanada.ca. Each event has a page with a
predictable address, which gives artist, title, format and cover. The PDF linked
from it adds the label, and tells a picture disc from the plain LP when the page
shows them alike. Notes about the pressing move from the title to the format.

- **April** is a full list, merged like Germany's.
- **Black Friday** is **based on** the US list. The page has only Canada's own
  titles and sends people to the US list for the rest. Every US release gets `ca`
  in its `markets`, and the season gets `"basedOn": { "ca": "us" }`.

For the apps: `markets` alone says what to show. `basedOn` only asks for a
notice, "Not every record reaches Canada. Ask your store." Shipped apps ignore it.

Canada is **off** until the repository variable `WATCH_CANADA` is `on`: until
then no script, scheduled or by hand, sends its site any request, covers included. How to start and stop it:
[PRD section 9](FEATURE_PRD_markets.md#canada-off-until-switched-on).

### What Record Store Day Canada allows

Agreed with Todd on 2026-12-29.

| We may | We may not, or must |
|---|---|
| Read the list or its PDF with a small script, once or twice a day | Fetch more often, or hide who is asking. The importer says `wax-wishlist-data` and links this repo |
| Show artist, title, label and format | Store or publish their descriptions. We didn't ask for them |
| Show their cover when no other source has one | Use their cover ahead of another source's |
| | In the app, link to their site and store list, and say that not every title reaches every store |

Their site asks AI crawlers to keep out. **Only the importer fetches it.** An
agent or a person working on the code uses a saved copy: run `ingest-market`
once with `WATCH_CANADA=on` and `--save=<folder>`, then with `--from=<folder>/<page>.html`. Keep those
copies out of this repo, which is public. The fixtures are a few records from each
page.

#### If they withdraw permission

1. `gh variable delete WATCH_CANADA`, and wait for any `watch-uk` or
   `ingest-market` run to finish. From then on nothing requests their site.
2. On an up-to-date `main`, delete the covers that came from their site:

   ```sh
   pnpm tsx scripts/remove-market-covers.ts ca --dry-run   # lists them
   pnpm tsx scripts/remove-market-covers.ts ca
   ```

   It goes by `releases/<season>/markets/cover-log.json`, for every season, so
   run it before deleting anything there. Covers from other sources stay, and so
   does one replaced since by another picture. Commit the result.
3. Take the list out as the PRD describes.

The files are still in the git history, and in any app build that bundled them.

## Records that aren't exclusives (`not-exclusive`)

An organizer sometimes lists a record and marks it as not exclusive.

- If it matches a US or UK release it is matched like any other row, and that
  release keeps its own `category`.
- Otherwise it becomes an extra with `category` `not-exclusive`. If another
  market lists the same extra without the mark, it is `exclusive`.
- `not-exclusive` may appear only in `extras.json`. The schema refuses it in
  `releases.json`, on writing and in `pnpm validate`.
- Apps show **no category label** for it, and none for any category they don't
  know. iOS already does that; Android 1.4 prints an unknown category as it
  stands, so 1.5 has to change. It isn't in the "Exclusive" filter.
- The marker isn't part of a row's key. If a revision adds or drops it, the
  extra keeps its id, cover, Discogs id and place on wishlists; only `category`
  changes, and `contentUpdatedAt` moves so the apps pick it up. If the row is
  matched to a US or UK release, nothing the apps read changes.

The report counts these rows. In 2026 there was one in 643, and it matched the
US list, so the samples hold no `not-exclusive` extra: test that case with a
made-up row.

## Pipeline

- `scripts/markets/adapter.ts`: the interface a market implements.
- `scripts/markets/merge.ts`: matches a list to `releases.json` with the UK
  matcher (artist + title, format as a tie-break, one-to-one, never two
  different volume or part numbers), then to other
  markets' extras, then makes extras of the rest.
- `scripts/markets/stamp.ts`, `apply.ts`: put `markets` on the releases and the
  season and write the files that changed. Every US or UK publish and the daily
  refresh end by re-applying the saved lists.
- `releases/<season>/markets/<code>.json`: the parsed list, its URL, and a map
  from row to extras id, so ids survive re-merges. When the list corrects a
  row's format, the row keeps its id (so its cover, Discogs id and place on
  wishlists) and its overrides. A corrected artist or title makes a new id.
- `releases/<season>/markets/<code>-overrides.json` (optional): fixes, keyed by
  the row key in the report.

  ```json
  {
    "match": { "jon-anderson-wahr-2xlp": "jon-anderson-the-band-geeks-true" },
    "marketOnly": ["a-wrongly-matched-row-lp"],
    "skip": ["not-a-record-lp"]
  }
  ```

  `match` takes the id of any release or extra. `marketOnly` keeps a row off
  the US and UK list. `skip` drops it.

- `scripts/ingest-market.ts` / the `ingest-market` workflow:

  ```sh
  pnpm tsx scripts/ingest-market.ts <season-id> <market> <list-url> [--dry-run]
  pnpm tsx scripts/ingest-market.ts <season-id> <market>     # re-merge after editing overrides
  pnpm tsx scripts/ingest-market.ts <season-id> <market> <list-url> --from=<saved copy> --dry-run
  ```

  A new version of a saved list that drops more than 15% of its rows is refused.
  If the source really removed them, add `--allow-removals` (`allow-removals` in
  the workflow).

  `--save=<folder>` keeps a copy of what it fetches.
  `--from` reads the list from a file and fetches nothing. A second file the list
  needs (Canada's PDF) has to be beside it, under the name `--save` gave it. The
  report lists matches to check, and **possible missed matches**: extras that look like a
  release nothing on the list matched. Read those first. In both 2026 lists
  every error found by eye was in that section.

- `scripts/fill-markets.ts [<season-id>] [--minutes=<limit>]`: looks up extras'
  missing Discogs ids and covers (the list's own cover first; Canada's last). The merge doesn't:
  run this after it by hand. The workflows commit the merged list first, then run
  this for up to 30 minutes and commit again. What's left waits for the next
  daily run. A list's cover that fails is tried again after 3 days and after 10
  more, then left. To have it tried again, delete its entry in
  `releases/<season>/markets/cover-log.json`.
- `scripts/remove-market-covers.ts <market> [--dry-run]`: deletes the covers that
  came from one market's list.
- `scripts/watch-markets.ts`, the `markets` job of `watch-uk.yml` (daily, after
  the UK job): merges each market's list for the upcoming season when it's new
  or revised. It opens one issue per market when a list can't be read, drops
  more than 15% of its rows, disappears, or is still missing 30 days before the
  event, and keeps what is saved. A failure doesn't affect the UK job. The
  repository variable `WATCH_MARKETS=off` stops it, and `WATCH_CANADA=on` adds
  Canada to it.

The job starts running as soon as it is on `main` (if `watch-uk` is enabled),
and will merge Germany's April 2027 list by itself. What happens, step by step,
and how to stop it: [PRD section 9](FEATURE_PRD_markets.md#9-rollout).

## Adding a market

1. Write `scripts/markets/<code>/` with a `MarketAdapter`. `text.ts` has the
   helpers for capitals, "Surname, First" and typographic quotes.
2. Add it to `ADAPTERS` in `scripts/markets/index.ts`.
3. Add its code and countries to `markets.json`. A country can be in one market
   only.
4. Dry-run it on a past list, read the report, and set `minRows` and
   `minMatchShare` from what you find. `rules` sets them per season, and says when
   a list is based on another.
5. If the organizer's permission has limits, use `optIn` and
   `coversAreLastResort`, and write the limits down here.

## Samples

Real merges of the 2026 lists for the apps to test with, made 2026-12-29 by the
matcher alone (no overrides). They aren't served to the apps, `extrasUrl` in
them points at a file that isn't there, and extras have no Discogs ids or
covers.

- `samples/2026-april-with-de/`: US and German lists. 353 releases (240 also in
  Germany) and 264 extras.
- `samples/2026-november-with-de/`: US, UK and German lists, so it has every
  combination: 225 releases, 16 of them UK exclusives Germany also has, and 11
  extras.

Each has `releases.json`, `extras.json` and `season.json` (the season object).
