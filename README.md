# Czech IT & Data jobs to Notion (all-czech-it-jobs-to-notion)

An Apify Actor that collects new Czech IT and data job offers from job boards, filters them by keyword, and adds each new offer as a page in a Notion database.

![Notion IT jobs](docs/notion%20IT%20jobs.png)

For the full history, design decisions and test results, see [DOCUMENTATION.md](DOCUMENTATION.md).

## Sources

| Source | How it is collected |
|---|---|
| Jobs.cz | Store Actor `shahidirfan/Jobs-cz-Scraper` (child run) |
| Profesia.cz | Store Actor `unfenced-group/profesia-cz-scraper` (child run) |
| junior.guru | Custom parser, `src/sources/junior-guru.ts` |
| datatalk.cz | Custom parser, `src/sources/datatalk.ts` |
| titans.cz | Custom parser, `src/sources/titans.ts` (job offers) |
| join.titans.eu | Custom parser, `src/sources/titans.ts` (freelance projects) |
| cocuma.cz | Custom parser, `src/sources/cocuma.ts` (first listing page only; salary not shown) |
| startupjobs.cz | Store Actor `tsutseisoftware/startupjobs-scraper` (child run, salary often empty) |
| cooljobs.eu | Custom parser, `src/sources/cooljobs.ts` (front page only, about 7 positions; company, location and salary not shown) |
| jobsik.cz | Custom parser, `src/sources/jobsik.ts` (IT category, all pages; company, city and salary parsed when shown). Default source from build 0.1.47 (pending build) |
| jobstack.it | Custom parser, `src/sources/jobstack.ts` (IT category pages chosen by query term; company, location and salary not shown) |
| asociace.ai | Custom parser, `src/sources/asociace-ai.ts` (job title and original URL; other fields are not shown) |
| jenprace.cz | Custom parser, `src/sources/jenprace.ts` (IT category, first listing page; company, location and salary when shown) |
| dobraprace.cz | Custom parser, `src/sources/dobraprace.ts` (IT category, first listing page; advertiser, location and salary when shown) |
| hitprace.cz | Custom parser, `src/sources/hitprace.ts` (nationwide profession listings chosen by the configured search phrases) |
| mpsv.cz | Custom parser, `src/sources/mpsv.ts` (official daily ICT/data changes; unavailable feed is skipped) |

cocuma.cz, asociace.ai, jenprace.cz, dobraprace.cz, hitprace.cz and mpsv.cz are not in the default `sources` input. Add a source by name to enable it.

## What it does

1. Fetches offers from the enabled sources.
2. Normalizes each offer to one shape: id, title, company, location, salary, URL, source, query.
3. Removes duplicates, both against earlier runs and across sources. Jobs.cz postings are matched by their posting number on any jobs.cz subdomain (for example o2.jobs.cz/pd/<number>), so the same job reached through prace.cz or another employer subdomain is counted once.
4. Applies the `cities` filter (if set) to every source's offers. Offers with no location always pass.
5. Keeps only offers whose title matches an enabled keyword group or a custom keyword, for every source. An offer with no keyword match is dropped, so turning every group off no longer lets all offers through. Drops offers matching an exclude keyword.
6. Saves the kept offers to the run's dataset and creates one Notion page per new offer.

## Input

| Field | Purpose |
|---|---|
| `sources` | Job boards to crawl |
| `groupDataBi`, `groupBackendFrontend`, `groupQaTesting`, `groupDevopsCloud`, `groupSecurity`, `groupItSupport`, `groupProjectProduct`, `groupSapErp` | Keyword groups to match in the title. Only Data and BI is on by default |
| `customKeywords` | Extra words to match in the title |
| `excludeKeywords` | Words that drop an offer when they appear in the title |
| `maxItemsPerSource` | Upper limit per source, 1 to 500, default 5 |
| `cities` | Keep only offers whose location contains one of these cities (accent and case ignored). Empty means all cities. Offers with no location always pass |
| `cocumaCities` | cocuma.cz only: narrow its listing to these cities. Empty falls back to `cities` |
| `notionDatabaseId` | 32-character ID from the Notion database URL |

Notion settings:

- **Token:** only the secret environment variable `NOTION_TOKEN`. It is not an input field.
- **Database ID:** the environment variable `notion_database_id` first, then the `notionDatabaseId` input.

Notion runs only when both a token and a database ID are found. Otherwise the Notion step is skipped and the log says so.

## Notion setup

1. Create an integration at notion.so/my-integrations and copy its secret token.
2. Create a database with these properties (names must match exactly): **Name** (title), **Company** (text), **Location** (text), **Salary** (text), **Source** (text), **URL** (url), **Query** (text), **Scraped** (date).
3. Share the database with the integration.
4. Copy the database ID from the database URL.
5. Set the token as the secret environment variable `NOTION_TOKEN` in Apify Console, and set the database ID as the environment variable `notion_database_id` (or as the `notionDatabaseId` input). Never paste the token into code or chat.

If `NOTION_TOKEN` or the database ID is missing, the Notion step is skipped and the log says so.

## Running

1. Run with a small `maxItemsPerSource` (5 to 10) and one or two keyword groups.
2. Check the dataset in Apify Console, then the Notion database.
3. When the output looks right, add a twice-daily schedule.

Local tests: `npm install`, then `npm test`. The tests use saved HTML and do not depend on live sites.

## Project structure

| File | Purpose |
|---|---|
| `src/main.ts` | Orchestrator: runs the sources, then dedup, filter, dataset and Notion push |
| `src/sources.ts` | Calls the Store Actors and maps their output to `JobOffer` |
| `src/sources/` | Custom parsers (junior.guru, datatalk.cz, Titans) and the shared fetch helper |
| `src/types.ts` | Shared `JobOffer` and `Input` types |
| `src/canonical.ts` | Stable cross-source id for each offer |
| `src/dedup.ts` | Remembers seen ids in a key-value store, capped at 20,000 |
| `src/filters.ts` | Keyword include and exclude matching on the title |
| `src/notion.ts` | Creates one Notion page per new offer |
| `.actor/` | Actor metadata and input schema |
| `test/` | Tests against saved HTML |

## Status

Jobs.cz, Profesia.cz, junior.guru and datatalk.cz have run live. titans.cz returns job offers in live tests. cocuma.cz works live: test run `ofFaxSXJimMj1qNci` (build 0.1.35, query "Praha") returned 5 items. Only page 1 of 233 open jobs is read. The default query list finds no cocuma matches, so use city or role words for cocuma. join.titans.eu has not yet returned an open project. Titans pagination reads listing pages 1 to 8 (build 0.1.32). Test run `aKNyhE5OfqUcOWEBG` on Titans with the Data and BI group collected 1 new offer, which did not match the filter. Wider coverage of join.titans.eu (120+ pages) is not yet confirmed.

Current build: 0.1.53 (jobstack.it parser, shared-category fix; test run `PdKRFo319oD1fNMue` with query "data analyst" returned 4 items and wrote 4 Notion pages, 0 failed). Build 0.1.50 added keyword terms (test run `w70IvlDY9egtJaJyx`, 16 pages, 0 failed). Earlier: build 0.1.41. Pending build 0.1.47 adds jobsik.cz to the default sources and reads all of its IT pages (not yet tested live). Tested live in two runs: `krvww7jlYMkVncQuR` (Jobs.cz and Profesia.cz: 65 offers pushed to Notion, 0 failed) and `hbQlUHkUGQLc03JGw` (all seven sources: 4 offers pushed, 0 failed; Titans and junior.guru returned 0 items). Cross-source dedup is not yet confirmed in the Notion database. The `cities` filter for all sources was added in build 0.1.37. See [DOCUMENTATION.md](DOCUMENTATION.md) and [PROGRESS.md](PROGRESS.md).
