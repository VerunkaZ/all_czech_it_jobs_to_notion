# all-czech-it-jobs-to-notion: progress (23 Nov 2026)

This public source snapshot is based on Apify build 0.1.92. Inwork and Profesia.sk are tracked in the source inventory for future access changes, but are not part of this snapshot's default run. No new automated adapter for Profesia.sk is included. The existing Profesia.cz integration and the legacy Inwork files are unchanged.

## 20 December 2026: public checkpoint

Cocuma and Jobstack descriptions were verified against captured public HTML in the Apify source (4,487 and 1,361 characters). The resolver also keeps offer descriptions out of the parent Apify dataset. Pages that require JavaScript rendering are not yet supported; there is no end-to-end live Notion verification for this snapshot.

### Verification of the public snapshot

TypeScript compiled and all 11 targeted description and offer-field tests passed. The full suite reported 28 passed and 8 failed; remaining failures cover older source tests, a Titans ID mismatch and an MPSV timeout. No live collection or Notion write was run.

## Goal
Collect Czech IT and data job offers twice a day and push new ones to a Notion database.

## Status

| Source | How | Status |
|---|---|---|
| Jobs.cz | Store Actor `shahidirfan/Jobs-cz-Scraper` (replaced `memo23`) | Tested live: 2 to 19 items per run. Company, location and salary often empty. Full-text toggle and Job Description link pending build (see Done) |
| Profesia.cz | Store Actor `unfenced-group/profesia-cz-scraper` | Tested live: 1 item in Notion. Zero hits for "bi developer" and "machine learning" on 19 Nov |
| junior.guru | Custom parser `src/sources/junior-guru.ts` | Live in the 19 Nov Notion run (6 rows in the database). Some postings link to other platforms (LinkedIn, profesia.sk) |
| datatalk.cz | Custom parser `src/sources/datatalk.ts` | Live in the 19 Nov Notion run (9 rows in the database) |
| Other portals | Not started | See `sources-list.md` |

## Done
- Pending build (19 Dec 2026, revision 93ad41fa83cee94d): Jobs.cz full text. `src/description.ts` (new) reads the documented `description_text` field and accepts it only when complete (no truncation flag, no trailing ellipsis, not empty). Complete text goes into the same create-page request as a collapsed "Job Description" toggle. The page then gets a link in the **Job Description** property through a PATCH on the returned page ID (one retry on 5xx, no second page). `src/sources.ts` sets `descriptionText` for jobs.cz only. `src/types.ts` adds `descriptionText`. Not built, not run, no Notion writes. Live sample check: the two items in dataset `Fb7SrrkmgQgFKJsU6` (child run from 12 Dec) end in an ellipsis, so the current field is a preview and most offers will get no link until a complete source is found.
- Build 0.1.80 (19 Dec 2026, ID ePczMqZXjGGZ5mLQ1, not tagged latest): cocuma.cz city handling moved to the global `cities` filter; `cocumaCities` ignored with a warning. Mocked tests passed in a sandbox copy. Live run not started (see DOCUMENTATION.md).
- Pending build 0.1.47 (4 Dec 2026, revision 964c6fd46b5ed093): jobsik.cz parser reads company, city and salary from `div.job-item` cards, follows `?paginator-page=N` until no next page (the old page-1 limit is removed; a 100-page guard stops a broken loop), and jobsik.cz is added to the `sources` default and prefill in the input schema. Not built or tested yet.
- Source change (4 Dec 2026, not built yet): startupjobs.cz added to the `sources` schema default and prefill. cooljobs.eu parser written in `src/sources/cooljobs.ts` (front page only; feed items with data-code `p<number>`, title in h1, URL `cooljobs.eu/<number>`, company, location and salary null). Wired into `src/main.ts` and `src/types.ts`. Needs a build and a live test; the URL form `cooljobs.eu/<number>` is unverified.
- Token input removed (4 Dec 2026, revision 3fd12abc23f7c56f): `NOTION_TOKEN` is read only from the secret environment variable.
- Dedup (pending build): `src/canonical.ts` matches `jobs.cz/(rpd|pd)/<number>` on any subdomain, so Jobs.cz-hosted offers from other employers map to the same `jobs.cz:<number>` key.
- Input schema (pending build): `sources` now lists all seven sources as a dropdown (`items.enum`), including cocuma.cz.
- Build 0.1.37 (29 Nov 2026): `cities` input added. Offers with no location always pass the filter. `cocumaCities` falls back to `cities` when empty.
- Build 0.1.35 (29 Nov 2026): cocuma.cz parser added. Build 0.1.34 failed on a type error, fixed by adding `cocuma.cz` to the source type in `src/types.ts`. Test runs: `AlQMfUqjIATcIsRqd` (default queries, 0 items) and `ofFaxSXJimMj1qNci` (query "Praha", 5 items).
- Renamed to `all-czech-it-jobs-to-notion` (builds 0.1.26, 0.1.27). `.actor/actor.json` and `package.json` use the new name.
- Build 0.1.19: join.titans.eu salary fixed (monthly range, not the per-day JSON-LD value). `titans.cz` and `join.titans.eu` in the default `sources`.
- titans.cz parser: detail-page JSON-LD `JobPosting` is inside `@graph`; the parser reads it there. Build 0.1.16 succeeded.
- Cross-source dedup via `src/canonical.ts`.
- Keyword filter: 8 user-selectable groups, custom keywords, custom exclude keywords, whole-word title matching.
- Notion code reads the token from `NOTION_TOKEN`.
- Build 0.1.4 failed on a TypeScript error (`fetchText` not defined in `src/main.ts`). Fixed in build 0.1.5.

## Not verified yet
- Blank company and location on several Jobs.cz and datatalk rows; duplicates across sources (ACEMA, Mercedes-Benz, FLO).
- Parser selectors are checked only against saved HTML and could break if the sites change.
- Profesia returns few IT titles per query; recall beyond a small sample is unknown.
- The Notion token was shared in chat earlier; rotate it, then store the new one as `NOTION_TOKEN` in Apify Console only.

## Next steps
1. Run all sources live with 5 items each and check the dataset.
2. Confirm the wider Titans scan (pages 1 to 8) finds offers that match a keyword group. Confirm join.titans.eu produces an open project.
3. Work through the remaining portals in `sources-list.md`.
4. Add the twice-daily schedule after a successful end-to-end run.

## Files
Project: `all-czech-it-jobs-to-notion` (Apify Actor `zpevakova.vero/all-czech-it-jobs-to-notion`)
Portal list: `sources-list.md`
Full documentation: `DOCUMENTATION.md`
