# Barcodes the official pages don't have

A release's `upc` comes from its page on recordstoreday.com. For the few with
none there, a person can approve one found on Discogs. People show these to shop
staff to scan, so **a wrong barcode is much worse than none.**

## 1. Find

Run the `find-barcodes` workflow by hand, with a season id or none for all. It can
only read: it commits nothing, and its report is an artifact of the run
(`report.md`, `report.json`, and a draft for each season). At about one request a
second, all 74 take roughly 10 minutes.

It searches releases (single pressings), not masters. One is **accepted** only
when every one of these says yes:

| Check | Yes means |
|---|---|
| Artist, title | The same words, leaving out edition words such as "Deluxe". A volume number on one side only is a no |
| Year | The year of the drop |
| Format and discs | The same carrier, size and count, and nothing else in the package. A list's "LP BOXSET" gives no count, so it is never accepted |
| Label | The pressing's label, its parent or its parent's parent |
| Country | US list, or both lists: a pressing for the US. UK list only: the UK or Europe |
| Record Store Day tag | Discogs' own |
| Barcode | Exactly one, 12 or 13 digits, with the right check digit |
| No rival pressing | No other that fits, or can't be ruled out, has another barcode, and every search result was seen |
| Ours alone | No other release of ours has the barcode, or the same artist, title and format |
| Barcode used once | On Discogs it is on this title only |

Anything less is a suggestion, with what speaks for and against it.

## 2. Approve

Open the pressing's page, compare it with ours, and add it to
`releases/<season-id>/reviewed-barcodes.json`:

```json
{
  "barcodes": {
    "a-release-id": {
      "upc": "036000291452",
      "discogsRelease": 12345,
      "approvedBy": "Todd Greco",
      "approvedOn": "2026-12-30"
    }
  },
  "withdrawn": {}
}
```

The draft has this shape with the name and date empty, which `pnpm validate`
refuses. Then run `refresh-art` for the season. The daily refresh does it too, but
stops 30 days after the event.

- It fills a barcode only where there is none.
- **An official one always wins.** Reviewed barcodes come off before the official
  pages are read, and go back on only where those still have none.
- **To take one back,** move its barcode to `withdrawn`
  (`"a-release-id": ["036000291452"]`). Deleting the entry leaves it published.
- Without the file, or with nothing in it, no published file changes.

Adding one to the season in `current.json` stamps `contentUpdatedAt`, so every
phone downloads that list once more. Approve a season's barcodes together.

## Discogs' terms

- Its API terms put barcodes among the data it gives away under CC0 (no rights
  reserved), as are its monthly data dumps.
- The apps don't name Discogs. This file and the report are for us.
- Before the first barcode goes live, read the "Notice" part of the
  [API terms](https://support.discogs.com/hc/en-us/articles/360009334593):
  it may ask applications that use the API to show a line about Discogs.
