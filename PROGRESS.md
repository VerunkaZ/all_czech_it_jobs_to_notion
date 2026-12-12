# all-czech-it-jobs-to-notion: progress (23 Nov 2026)

> **Current as of 12 December 2026.** The Apify source snapshot is build **0.1.73** (compiled). The last all-source live test used build **0.1.70**. See [README](README.md) for current behavior and [source inventory](sources-list.md) for source status. The historical notes below describe their original builds and are not current configuration.

## Verified release status

- Build **0.1.70**: 19 sources in one live run, with Prague selected and a cap of 15 offers retained per source. After filtering and deduplication, 2 new pages were written to Notion and verified; no failed writes. This is not a guarantee of results from every site. The cap applies to offers retained by this Actor, not necessarily to requests or results fetched by upstream Store Actors.
- Build **0.1.73**: compiled successfully, not run live. Includes the explicit-employer text fallback for Asociace AI and the Indeed file import. The employer fallback has not been verified in a subsequent live run. CoolJobs detail extraction is implemented and existing cards were backfilled where verified, but a new CoolJobs location write was not demonstrated by the full live run.
- Inwork and Tip-práce are not used in the regular live configuration. Contractors.cz and Glassdoor are candidates only. Indeed is not a live collector. No new schedule, integration or public Actor release was enabled.

---

## Goal
Collect Czech IT and data job offers twice a day and push new ones to a Notion database.

## Status

| Source | How | Status |
|---|---|---|
| Jobs.cz | Store Actor `shahidirfan/Jobs-cz-Scraper` (replaced `memo23`) | Tested live: 2 to 19 items per run. Company, location and salary often empty |
| Profesia.cz | Store Actor `unfenced-group/profesia-cz-scraper` | Tested live: 1 item in Notion. Zero hits for "bi developer" and "machine learning" on 19 Nov |
| junior.guru | Custom parser `src/sources/junior-guru.ts` | Live in the 19 Nov Notion run (6 rows in the database). Some postings link to other platforms (LinkedIn, profesia.sk) |
| datatalk.cz | Custom parser `src/sources/datatalk.ts` | Live in the 19 Nov Notion run (9 rows in the database) |
| titans.cz | Custom parser `src/sources/titans.ts`, in default `sources` | Live test on build 0.1.19 (run `zwAYiaY7o2uRTBWO9`): 5 offers, all titans.cz, monthly CZK salary. Build 0.1.32 reads listing pages 1 to 8; test run `aKNyhE5OfqUcOWEBG` collected 1 new offer, which did not match the Data and BI filter |
| join.titans.eu | Same parser, projects listing (freelance) | Build 0.1.19 run `zwAYiaY7o2uRTBWO9` returned 0 join.titans.eu items. All 6 projects checked were filled. Open project not yet confirmed |
| cocuma.cz | Custom parser `src/sources/cocuma.ts`, not in default `sources` | Live test on build 0.1.35 (run `ofFaxSXJimMj1qNci`, query "Praha"): 5 items, page 1 only (233 open jobs). Default queries returned 0. Salary always empty. Build 0.1.36 added `q` and `city` filters (run `bVH6H0WHe17T8iBpj`, 5 Praha items). Build 0.1.38 city filter tested (see Done) |
| startupjobs.cz | Store Actor `tsutseisoftware/startupjobs-scraper`, source tag `startupjobs.cz`, not in default `sources` | Wired in build 0.1.44. Live test run `7m1L9ZHk4aCe3c8VE` (query "python", 5 items, Praha, all with URLs, salary empty) |
| jobsik.cz | Custom parser `src/sources/jobsik.ts`, default `sources` from build 0.1.47 | Live test on build 0.1.46 (run `YQ7GWFraJE7axbCxt`): 5 items, Notion 5 pages, 0 failed; company, location and salary were empty. Build 0.1.47 parses those fields and reads all IT pages (pending build, not yet tested) |
| jobstack.it | Custom parser `src/sources/jobstack.ts`, not in default `sources` | Build 0.1.52. Test run `PdKRFo319oD1fNMue` (query "data analyst", 4 items, Notion 4 pages, 0 failed). Query "python" matched no Data and BI titles. Build 0.1.60 parses company and location (see Done); not yet verified live |
| inwork.cz | Custom parser `src/sources/inwork.ts`, not in default `sources` | Build 0.1.54 (`soJ639b6pbomHQ6x1`). Test run `0dn5hrkhqnXOoC0VR` FAILED: the IT category page returned HTTP 403 to the Actor's plain fetch, while the web fetch tool read it. Not yet fixed |
| Other portals | Not started | See `sources-list.md` |

## Done
- Build 0.1.60 (10 Dec 2026, built and SUCCEEDED; test run `3vr6A7KggKDR5N4YP` returned 1 startupjobs.cz item, no jobstack.it item because its 21 IDs are still in the seen list). Includes the jobstack.it company and location parser in `src/sources/jobstack.ts`: review fixes applied to v0.1. Jobs.cz and Profesia.cz offers use the canonical id (`src/sources.ts`). Only offers written to Notion are marked seen, so rejected or failed-push offers are checked again next run (`src/main.ts`). Code default `sources` now matches the input form, eight sources (`src/main.ts`). `join.titans.eu` added to the `JobOffer.source` union (`src/types.ts`). Notion requests spaced about 350 ms apart with up to 5 attempts on 429 (`src/notion.ts`). Proxy removal from `src/sources/fetch.ts` not done (user did not select it). Filter docs fix (DOCUMENTATION.md filter sections, `src/filters.ts`) not done.
- Build 0.1.57 (5 Dec 2026, build `GT2FhoIOJ50ODTixE`): inwork.cz fetch switched to the residential proxy group. Test run `UfHEVAd4MJsfUCJxD` (query "python", Data and BI on) still got HTTP 403, so the residential proxy is blocked too. inwork.cz is not usable from the Actor for now.
 (failed, TypeScript error on proxy URL) and 0.1.56 (5 Dec 2026, build `1gQadl7na2117RXEw`): inwork.cz page is fetched through an Apify datacenter proxy (`fetchTextViaProxy` in `src/sources/fetch.ts`, `undici` added to `package.json`). Test run `uOafORcmGcKmUYhQF` (query "python", Data and BI on) still got HTTP 403, so the datacenter proxy is blocked too. Next: residential proxy group switched on in `fetch.ts` (build in progress, test pending).
- Build 0.1.54 (5 Dec 2026, build `soJ639b6pbomHQ6x1`): inwork.cz parser added (`src/sources/inwork.ts`, IT category page 1, title from link text, location from URL path, company from bold text, salary only when shown). Wired into `src/types.ts` and `src/main.ts`. Test run `0dn5hrkhqnXOoC0VR` (query "python", Data and BI on, Notion on) failed with HTTP 403 on inwork.cz, so nothing was written to Notion. Needs a request that passes the site's bot check before the parser can be tested.
- Build 0.1.53 (5 Dec 2026, build `4tQi92lcQeGhxE7wt`): jobstack.it fix. Each category is read once per run; a second term with the same category is skipped and logged ("shares category ... skipped"); terms with no mapping are logged too. The `runJobstack` comment now matches the code.
- Build 0.1.52 (5 Dec 2026): jobstack.it parser (`src/sources/jobstack.ts`). Query terms map to jobstack.it category pages (data analyst to analytik, python to python-developer, data engineer and bi developer to specialista-data-bi-dwh-bigdata). Test run `PdKRFo319oD1fNMue` (query "data analyst", Data and BI on): 10 collected, 4 matched, dataset `9yWclz1e1InMvEjZI` with 4 items, Notion "created 4 pages, 0 failed". Fixed in 0.1.53: the shared category is now logged as skipped, not silently repeated.
- Build 0.1.50 (4 Dec 2026): new keyword terms in `src/filters.ts` (software engineer, software developer, software architect, AI developer, ML developer, agentic, agentic AI, low code developer, low-code developer). Bare "developer" left out. Test run `w70IvlDY9egtJaJyx` (Software Engineering and Data and BI groups, 5 items per source, Notion on): 16 items in dataset `WIwHQdtahefP5VnK4` (jobs.cz 9, startupjobs.cz 7), log "Collected 30 offers, 24 new, 16 match filters", Notion "created 16 pages, 0 failed". Only the seen-list dedup applies to offers from earlier runs, so the new terms reach only offers not yet seen.
- Keyword filter required for all sources (4 Dec 2026, revision 086d908f50d4e79f, pending build): `matchesFilters` in `src/filters.ts` now drops any offer whose title has no keyword match. Before, an empty keyword list let every offer through, which is how non-IT jobsik.cz pages (for example "Administrativní pracovník") reached Notion in run `aA5to17bNphGiwPQu`. Not built or tested yet.
- Pending build 0.1.47 (4 Dec 2026, revision 964c6fd46b5ed093): jobsik.cz parser reads company, city and salary from `div.job-item` cards, follows `?paginator-page=N` until no next page (the old page-1 limit is removed; a 100-page guard stops a broken loop), and jobsik.cz is added to the `sources` default and prefill in the input schema. Not built or tested yet.
- Source change (4 Dec 2026, not built yet): startupjobs.cz added to the `sources` schema default and prefill. cooljobs.eu parser written in `src/sources/cooljobs.ts` (front page only; feed items with data-code `p<number>`, title in h1, URL `cooljobs.eu/<number>`, company, location and salary null). Wired into `src/main.ts` and `src/types.ts`. Needs a build and a live test; the URL form `cooljobs.eu/<number>` is unverified.
- Build 0.1.44 (4 Dec 2026): startupjobs.cz added via Store Actor `tsutseisoftware/startupjobs-scraper` (`runStartupJobs` in `src/sources.ts`, `startupjobs.cz` in the source type). Details and company info off to keep cost low. Test run `7m1L9ZHk4aCe3c8VE`: 5 items in dataset `BPijg0v68GGSBl1mG`, 9 seconds.
- Build 0.1.43 (4 Dec 2026): `cheerio` added as a direct dependency in `package.json` after build 0.1.42 failed with missing-module errors. Test run `Rn7XzuVJVLYGJE3jO` (all seven sources, Notion on): 4 items, Notion 4 pages created, 0 failed. Titans and cocuma.cz returned no items.
- Token input removed (4 Dec 2026, revision 3fd12abc23f7c56f): `NOTION_TOKEN` is read only from the secret environment variable.
- Build 0.1.41 (30 Nov 2026): tested live. Run `krvww7jlYMkVncQuR` (Jobs.cz and Profesia.cz, Notion on) collected 181 offers, 86 new, 65 matched filters, 34 removed by the Prague city filter. Notion: 65 pages created, 0 failed. Profesia.cz returned 0 for "machine learning" and "bi developer"; its robots.txt check still logs "getProxy is not defined". Cross-source dedup (canonical.ts) not yet confirmed in the Notion database.
- Dedup (pending build): `src/canonical.ts` matches `jobs.cz/(rpd|pd)/<number>` on any subdomain, so Jobs.cz-hosted offers from other employers map to the same `jobs.cz:<number>` key.
- Input schema (pending build): `sources` now lists all seven sources as a dropdown (`items.enum`), including cocuma.cz.
- Build 0.1.38 (29 Nov 2026): city filter for all sources. The log reports how many offers it removed. Test run `heLYBFSrtHmnr2Znl` (cocuma.cz and datatalk.cz, cities Praha and Brno): 10 collected, 1 removed by the city filter, 0 new (already in Notion).
- Build 0.1.37 (29 Nov 2026): `cities` input added. Offers with no location always pass the filter. `cocumaCities` falls back to `cities` when empty.
- Build 0.1.35 (29 Nov 2026): cocuma.cz parser added. Build 0.1.34 failed on a type error, fixed by adding `cocuma.cz` to the source type in `src/types.ts`. Test runs: `AlQMfUqjIATcIsRqd` (default queries, 0 items) and `ofFaxSXJimMj1qNci` (query "Praha", 5 items).
- Build 0.1.32 (23 Nov 2026): Titans listing pagination raised from pages 1 to 3 to pages 1 to 8 in `src/sources/titans.ts`. Test run `aKNyhE5OfqUcOWEBG` (Titans only, Data and BI on, Notion off, 5 items): 1 new offer collected, 0 matched the filter.
- Build 0.1.29 (23 Nov 2026): database ID read from env `notion_database_id`. Run `Qluy1s6zKj7lJLh67` created 8 Notion pages, 0 failed.
- Renamed to `all-czech-it-jobs-to-notion` (builds 0.1.26, 0.1.27). `.actor/actor.json` and `package.json` use the new name.
- Build 0.1.21 (22 Nov 2026): Data and BI keyword group expanded in `src/filters.ts`. Test run `45nP7kw7a76fzycZE` on titans.cz: 5 offers collected, 0 matched, as expected for SAP and IT admin titles.
- Build 0.1.19: join.titans.eu salary fixed (monthly range, not the per-day JSON-LD value). `titans.cz` and `join.titans.eu` in the default `sources`.
- titans.cz parser: detail-page JSON-LD `JobPosting` is inside `@graph`; the parser reads it there. Build 0.1.16 succeeded.
- Cross-source dedup via `src/canonical.ts`.
- Keyword filter: 8 user-selectable groups, custom keywords, custom exclude keywords, whole-word title matching.
- Notion code reads the token from `NOTION_TOKEN`.
- Build 0.1.25: Notion push test created 5 pages, 0 failed (run `k6tCJs0vKqQXRDbHo`).
- Notion push verified earlier: run `jnacsTDfQi4BaAqlo` (build 0.1.12, 19 Nov 2026) created 19 pages, 0 failed.
- Build 0.1.4 failed on a TypeScript error (`fetchText` not defined in `src/main.ts`). Fixed in build 0.1.5.

## Not verified yet
- Resolved 23 Nov 2026: the rows from run Qluy1s6zKj7lJLh67 are confirmed in the user's Notion database.
- Run `ISXW2gMxgqfdb4N9E` (19 Nov) skipped Notion because no `notionDatabaseId` was in its input.
- Blank company and location on several Jobs.cz and datatalk rows; duplicates across sources (ACEMA, Mercedes-Benz, FLO).
- Profesia run logged "getProxy is not defined" on the robots.txt check.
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
