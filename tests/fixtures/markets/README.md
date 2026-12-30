# Frozen market lists

recordstoredaygermany.de's release pages, each fetched once on 2026-12-29 and
kept whole, scripts and all, as the parser meets them.

- `de-2026.html`: <https://www.recordstoredaygermany.de/exklusive-releases/releases-zum-rsd-2026/>,
  the April 2026 list ("Stand: 09.04.2026"), 504 rows.
- `de-2026-black-friday.html`: <https://www.recordstoredaygermany.de/2026/10/06/black-friday-2026/>,
  the Black Friday 2026 list, 139 rows. Two of its headers differ from April's.

recordstoredaycanada.ca's pages, **trimmed** to a few records each and to the
markup the parser reads. Don't replace them with whole pages: this repo is
public, and our permission doesn't cover that (docs/markets.md). From copies the
importer saved on 2026-12-29. Their PDFs aren't here: `tests/helpers/canada.ts`
builds small ones with the same layout.

- `ca-2026-trimmed.html`: April 2026, 12 of 282 records.
- `ca-2026-black-friday-trimmed.html`: Black Friday 2026, 7 of 17 records.
