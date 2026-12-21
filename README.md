# Czech IT & Data jobs to Notion (all-czech-it-jobs-to-notion)

This public source snapshot is based on Apify build 0.1.92. Inwork and Profesia.sk are tracked in the source inventory for future access changes, but are not part of this snapshot's default run. No new automated adapter for Profesia.sk is included. The existing Profesia.cz integration and the legacy Inwork files are unchanged.

An Apify Actor that collects new Czech IT and data job offers from job boards, filters them by keyword, and adds each new offer as a page in a Notion database.

For the full history, design decisions and test results, see [DOCUMENTATION.md](DOCUMENTATION.md).

## Sources

| Source | How it is collected |
|---|---|
| Jobs.cz | Store Actor `shahidirfan/Jobs-cz-Scraper` (child run) |
| Profesia.cz | Store Actor `unfenced-group/profesia-cz-scraper` (child run) |
| GetJob.cz | Direct public IT listings; native postings only, with shared filters and deduplication. |
| junior.guru | Custom parser, `src/sources/junior-guru.ts` |
| datatalk.cz | Custom parser, `src/sources/datatalk.ts` |
| titans.cz | Custom parser, `src/sources/titans.ts` (job offers) |
| join.titans.eu | Custom parser, `src/sources/titans.ts` (freelance projects) |
| cocuma.cz | Custom parser, `src/sources/cocuma.ts` (searched by phrase; first listing page by default; city filtered by the global `cities` input; salary not shown) |
| startupjobs.cz | Store Actor `tsutseisoftware/startupjobs-scraper` (child run, salary often empty) |
| linkedin.com | Store Actor `BHzefUZlZRKWxkTck` (child run; one title/location search per query and city; Czech Republic when no cities are set) |
| cooljobs.eu | Custom parser, `src/sources/cooljobs.ts` (front page only, about 7 positions; company, location and salary not shown) |
| jobsik.cz | Custom parser, `src/sources/jobsik.ts` (IT category, all pages; company, city and salary parsed when shown). Included in the input defaults |
| jobstack.it | Custom parser, `src/sources/jobstack.ts` (IT category pages chosen by query term; company from the logo when it follows the title, location and salary parsed; not yet verified live) |

See [the source inventory](sources-list.md) for standard sources, disabled integrations and validation status. GetJob.cz is a standard source; the authorized Indeed import is separate.

Inwork and Profesia.sk stay listed in the [source inventory](sources-list.md) for future evaluation; neither is selected by default.

## What it does

1. Fetches offers from the enabled sources.
2. Normalizes each offer to one shape: id, title, company, location, salary, URL, source, query.
3. Removes duplicates, both against earlier runs and across sources. Jobs.cz postings are matched by their posting number on any jobs.cz subdomain (for example o2.jobs.cz/pd/<number>), so the same job reached through prace.cz or another employer subdomain is counted once.
4. Applies the `cities` filter (if set) to every source's offers. Offers with no location always pass.
5. Keeps only offers whose title matches an enabled keyword group or a custom keyword, for every source. An offer with no keyword match is dropped, so turning every group off no longer lets all offers through. Drops offers matching an exclude keyword.
6. Marks as seen only the offers written to Notion. Every enabled source uses the same Notion write path; failed page writes are logged and do not prevent later offers from being attempted. Offers rejected by filters or failed writes are checked again on the next run. For each matching new offer, the Actor attempts to extract a complete description from its public detail page, following at most one redirect to a company career site. It writes the description only when the page can be verified; JavaScript-only or unrecognized pages still get a normal Notion card.

## Input

| Field | Purpose |
|---|---|
| `sources` | Job boards to crawl. Default: the 22 source selections listed in the input form, including `linkedin.com` |
| `groupDataBi`, `groupBackendFrontend`, `groupQaTesting`, `groupDevopsCloud`, `groupSecurity`, `groupItSupport`, `groupProjectProduct`, `groupSapErp` | Keyword groups to match in the title. Only Data and BI is on by default |
| `customKeywords` | Extra words to match in the title |
| `excludeKeywords` | Words that drop an offer when they appear in the title |
| `maxItemsPerSource` | Upper limit per source, 1 to 500, default 30. LinkedIn receives all titles and locations in one call and uses this value as its results-per-search cap; the integration then caps combined unique offers to this number |
| `cities` | Keep only offers whose location contains one of these cities (accent and case ignored). Default: Praha, which also matches Prague. Empty means all cities. Offers with no location and remote or home-office offers always pass |
| `notionDatabaseId` | 32-character ID from the Notion database URL |

Notion settings:

- **Token:** only the secret environment variable `NOTION_TOKEN`. It is not an input field.
- **Database ID:** the environment variable `notion_database_id` first, then the `notionDatabaseId` input.

The LinkedIn child Actor uses the standard Apify `APIFY_TOKEN`; when that is unset, it also accepts the secret environment variable `Apify`. The token is never logged or included in Actor input.

Notion runs only when both a token and a database ID are found. Otherwise the Notion step is skipped and the log says so. Notion requests are spaced about 350 ms apart and retried up to 5 times on a 429 response (build 0.1.60).

Every matching new offer is checked for a complete description, using source-provided text when available or fetching its public detail page (and at most one redirect). Recognized JobPosting metadata, known page templates, or a uniquely marked description are supported. A complete description is added as a collapsed toggle on the Notion page; the **Job Description** property links to that page. The original **URL** remains unchanged. Missing, truncated, ambiguous, or unrecognized text is omitted, but the normal offer card is still written. JavaScript-rendered pages are not supported.

## Notion setup

1. Create an integration at notion.so/my-integrations and copy its secret token.
2. Create a database with these properties (names must match exactly): **Name** (title), **Company** (text), **Location** (text), **Salary** (text), **Source** (text), **URL** (url), **Query** (text), **Scraped** (date), **Job Description** (url).
3. Share the database with the integration.
4. Copy the database ID from the database URL.
5. Set the token as the secret environment variable `NOTION_TOKEN` in Apify Console, and set the database ID as the environment variable `notion_database_id` (or as the `notionDatabaseId` input). Never paste the token into code or chat.

If `NOTION_TOKEN` or the database ID is missing, the Notion step is skipped and the log says so.

## Running

1. Run with a small `maxItemsPerSource` (5 to 10) and one or two keyword groups.
2. Check the dataset in Apify Console, then the Notion database.
3. When the output looks right, add a twice-daily schedule.

LinkedIn receives the full `searchQueries` list and configured `cities` list in one Actor run, with `rows` set to `maxItemsPerSource`. The scraper can return up to that many results for each title/location search; the integration deduplicates and caps the combined offers at `maxItemsPerSource`, matching the overall per-source cap. To collect more than one LinkedIn offer, make sure `linkedin.com` is enabled and set `maxItemsPerSource` to at least 2 (default 30). Saved Apify run input overrides code defaults. Search terms, selected cities, filters, and LinkedIn's available results can still reduce the final count.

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
| `src/description.ts` | Completeness checks and the collapsed Job Description toggle |
| `src/page-description.ts` | Extracts descriptions from public detail pages |
| `src/page-redirect.ts` | Follows at most one redirect for detail-page extraction |
| `src/notion.ts` | Creates one Notion page per new offer and sets its Job Description link |
| `.actor/` | Actor metadata and input schema |
| `test/` | Tests against saved HTML |

## Status

Cocuma and Jobstack descriptions were verified against captured public HTML in the Apify source (4,487 and 1,361 characters). The resolver also keeps offer descriptions out of the parent Apify dataset. Pages that require JavaScript rendering are not yet supported; there is no end-to-end live Notion verification for this snapshot.
