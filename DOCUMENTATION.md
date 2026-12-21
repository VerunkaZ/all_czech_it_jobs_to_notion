# all-czech-it-jobs-to-notion: documentation

This public source snapshot is based on Apify build 0.1.92. Inwork and Profesia.sk are tracked in the source inventory for future access changes, but are not part of this snapshot's default run. No new automated adapter for Profesia.sk is included. The existing Profesia.cz integration and the legacy Inwork files are unchanged.

## Engineering log · 19–20 December 2026 (Europe/Prague)

### What broke, why, and what was checked

| Area | Cause / finding | Fix or current status |
| --- | --- | --- |
| Cocuma city coverage | A separate site-side city filter could drop listings before the shared filter saw them. | The agreed design is one shared city filter, including recognised Prague districts. Review the saved configuration and a representative live run before claiming full coverage. |
| Source diagnostics | A successful Actor run did not show whether an individual source was empty, filtered, duplicated or failed. | Per-source counters separate returned, valid, duplicate, filtered, matched and written offers. The 06:04 run showed that one write can succeed even when no description is prepared. |
| Description leakage | The main dataset originally received the whole description. The Jobs.cz helper could also store full details in its own output. | The main dataset strips descriptionText; the Jobs.cz helper runs with detail collection off. Full text goes to the Notion card body, not the main output; existing helper data was not purged. |
| Missing Jobs.cz descriptions | The first detail request could return a trailing-slash redirect. The later Jobs.cz-only resolver still rejected employer subdomains and did not follow redirects. | Build 0.1.89 normalised the slash but did not solve employer pages. In the 05:31 test (30 each from Jobs.cz and StartupJobs), five Job cards were written, all from Jobs.cz, and zero descriptions were automatic. Three were briefly added manually; those were not an Actor success. |
| StartupJobs and HitPráce | Listing collection and full-text extraction are separate. The old code only extracted details for Jobs.cz. | Both sources can supply listings; the earlier version wrote metadata only for these sources. The shared detail resolver now attempts the public detail for every new, matched offer, regardless of source. |
| Notion layout | The table and the layout inside each offer card were confused during a change. | Table layout restored. Name → Open shows the card body; the table properties remain available. No change to the Actor's Notion mapping is part of this fix. |
| Test settings and cleanup | Save & start saved the test input and triggered an extra run while restoring defaults. | The extra run wrote no Notion cards. The 22 test-day cards were moved to Notion Trash and the three corresponding main Apify datasets were removed after confirmation; run history and helper datasets were not intentionally changed. |
| GitHub sync and additional sources | Live description coverage was not proven. LinkedIn/Indeed/Glassdoor are not interchangeable with an approved data feed. | No GitHub push or publication. Keep unresolved sources out of live tests unless their input is verified. |

### Shared description resolver

The resolver runs after deduplication and filtering, immediately before the Notion write. It tries the original public HTTPS detail and follows at most one HTTP redirect, to the first destination only. It accepts a uniquely matched JobPosting description or a specific recognised description element. The existing direct Jobs.cz layout remains supported. The original source URL is preserved. The resolver does not execute page scripts, send credentials or cookies, follow links on the destination page, or bypass a blocked response. DNS answers must be public and the connection uses a validated IP address while still verifying the HTTPS hostname.

**Build 0.1.90:** TypeScript rejected the extra autoSelectFamily option. The correction removes that option but keeps the explicit IP family, validated address and pinned lookup.

**Verified locally:** 12 deterministic cases passed, including arbitrary employer domains, a normal first redirect, a second redirect being rejected, private and mixed DNS, a prohibited literal IP, a URL with credentials, HTTP 403, a JavaScript-only shell, a wrong or ambiguous posting title, and the original Jobs.cz layout. An earlier isolated Notion check independently proved that a supplied 3,177-character description is preserved in the payload. The mock verification is not a live Notion write or a measurement of coverage.

**Build 0.1.91 passed** in Apify (build only; no live collection or Notion write). Full-text coverage is not yet verified by source. If the first public HTTPS destination supplies no verifiable description (including JavaScript-only pages like the previously inspected NN and CEZ examples, blocked or expired listings, or a second redirect), the offer keeps metadata only. Next: read back a bounded, separately approved Notion pilot and measure coverage by source.

**HTML template follow-up:** Cocuma and Jobstack returned HTTP 200 and contained the description in ordinary HTML, but neither sample exposed matched JobPosting metadata. The new fallback selects Cocuma job-detail sections and Jobstack description, requirements and benefits separately, with a matching title and a verified detail URL. Local replay of the captured pages recovered 4,487 and 1,361 characters respectively; unrelated titles, injected contact links and navigation were rejected. NN and CEZ still need browser rendering on the first destination because their raw HTML has an empty vacancy container. No live collection or Notion sync was run for this change.

This document explains the steps taken to build this Actor and the logic behind each part of the code.

The Actor was renamed from `czech-it-data-jobs-notion-v2` to `zpevakova.vero/all-czech-it-jobs-to-notion` (builds 0.1.26 and 0.1.27). The npm name in `package.json` was changed to match.

## Current integration notes

- GetJob.cz reads the public IT listing directly, keeps only native postings, applies Search Queries and the shared city and relevance filters, and stops after the source cap or five listing pages. It stores listing metadata, not full text or recruiter details. HTTP refusal or a changed response shape is reported as a source failure.
- The per-source quality log distinguishes valid records, duplicates, filtered records and successful Notion writes. Offline job-description tests covered the Notion payload, link retry and the metadata-only projection for the parent dataset. The parent Actor now omits descriptionText from its dataset but still supplies eligible text to Notion. The Jobs.cz child Actor can separately retain its own detailed output; this change does not modify child storage or historical datasets.

## Goal

Collect new Czech IT and Data job offers from job boards twice a day, filter them for relevance, and add them to a Notion database so the user can review them quickly.

## Design decisions

1. **Reuse existing Store Actors where they exist.** Jobs.cz (`shahidirfan/Jobs-cz-Scraper`, replacing `memo23/jobscz-scraper`, which failed in test runs) and Profesia.cz (`unfenced-group/profesia-cz-scraper`) have maintained scrapers in the Apify Store. Our Actor calls them as child runs instead of reimplementing their parsing.
2. **Write custom code only for the rest.** The other sites on the list have no dedicated Store Actor. Their scraping code must be written and tested against the live pages, because selectors cannot be verified from memory.
3. **One shared pipeline for all sources.** Every source, whether a child Actor or custom code, produces the same `JobOffer` shape. Deduplication, filtering, and the Notion push run once, on that shape.
4. **Keep the Notion token secret.** The code reads it from the environment variable `NOTION_TOKEN` only. It is not an Actor input. Never write it to code, logs, or the chat.

## Project structure

| File | Purpose |
|---|---|
| `src/main.ts` | Orchestrator: runs the sources, then dedup, filter, dataset, and Notion push |
| `src/sources.ts` | Calls the Store Actors (Jobs.cz via shahidirfan, Profesia.cz) and maps their output to `JobOffer` |
| `src/sources/junior-guru.ts`, `src/sources/junior-guru-run.ts` | junior.guru parser |
| `src/sources/datatalk.ts` | datatalk.cz parser |
| `src/sources/titans.ts` | titans.cz and join.titans.eu parsers |
| `src/sources/fetch.ts` | Shared fetch helper |
| `src/types.ts` | Shared `JobOffer` and `Input` types |
| `src/dedup.ts` | Remembers seen job IDs in a key-value store, so each job is pushed once |
| `src/canonical.ts` | Stable cross-source id for each offer |
| `src/filters.ts` | Keeps offers whose title matches an enabled keyword group or a custom keyword (whole word, case-insensitive), and drops titles containing an exclude keyword |
| `src/notion.ts` | Creates one Notion page per new offer through the Notion REST API |
| `.actor/input_schema.json` | Input form shown in Apify Console |
| `.actor/actor.json` | Actor metadata (name `all-czech-it-jobs-to-notion`) |
| `sources-list.md` | Full list of job portals, with the Store Actor or custom parser for each |
| `test/main.test.ts` | Tests that run against saved HTML, not live sites |

## Job descriptions and the Notion detail link

Every matching new offer from every enabled source is passed through the shared public-detail resolver before the Notion write. The resolver fetches the original URL and follows at most one redirect, which permits a job-board URL to reach a company career page.

- **Sources:** complete source-provided `description_text` is retained where available; otherwise the resolver tries the offer's public detail page regardless of source. `description_html` from the Jobs.cz Actor is not read.
- **Completeness:** text is used only when it has visible content, no truncation flag (`isTruncated`, `descriptionTruncated`, `truncated`) is set, and it does not end in an ellipsis (`...` or the single ellipsis character). No character-count rule is applied, because a length check cannot prove the text is complete.
- **Extraction:** accepts a uniquely title-matched JobPosting description, recognized templates, or one uniquely marked description element on a page whose heading matches the offer. The original offer URL remains unchanged.
- **Notion layout:** the create-page request carries a collapsed toggle "Job Description" with the text split into paragraphs (line breaks and indentation kept, segments of at most 2000 characters), then the original URL and the capture time. If the text would need more than the 100-block request limit, no toggle is written.
- **Link:** after a successful create, the code sets the **Job Description** property (a URL property) to the internal Notion link of the same page. The original **URL** property is unchanged. The PATCH is retried once on a server error. If it still fails, the card stays and a warning with the status is logged. No second page is created.
- **Logs:** source text is never logged. Description extraction failures are logged by source and title.
- **Limits:** JavaScript-only content, blocked pages, ambiguous titles, and a second redirect are not extracted. Missing descriptions do not prevent creation of the normal Notion offer card.
- **Notion source column:** configured as rich text, so any enabled source name can be written without managing select options. A failed page create is logged and does not stop later offers from being attempted.
- **Not verified:** the target Notion database schema and live write still need to be checked. Tests use synthetic data and stubbed fetch.
- **Not changed:** existing cards, comments, statuses, and dedup state. No backfill.

## Logic of each step

### 1. Build the source list (`sources.ts`)

For each search query and each enabled source, the orchestrator prepares one call:

- **Jobs.cz:** each query is passed as `keyword` to `shahidirfan/Jobs-cz-Scraper`, together with `results_wanted` and `collectDetails: true` (needed for company names).
- **Profesia.cz:** the query is passed as `searchQuery` to `unfenced-group/profesia-cz-scraper`, together with `maxItems`.
- **junior.guru, datatalk.cz, titans.cz, join.titans.eu:** custom fetch and parse, no child run.

Each Store Actor call is a child run. The orchestrator waits for it to finish, then reads its default dataset.

### 2. Normalize results

Each source returns its own field names. The code maps them to one shape: `id`, `title`, `company`, `location`, `salary`, `url`, `source`, `query`. Fields a source does not return are left empty rather than guessed.

Jobs.cz location and salary are not returned by the Store Actor, so they stay empty. Company names carry a "Detail pozice |" prefix, which is stripped; placeholder values such as "..." are set to empty. Profesia output was checked live (company, location, salary populated).

### 3. Deduplicate (`dedup.ts`, `canonical.ts`)

Each offer gets a canonical `id`. Jobs.cz postings use `jobs.cz:<number>` from the `/rpd/<number>/` or `/pd/<number>/` path, on any jobs.cz subdomain (for example `o2.jobs.cz/pd/<number>`), so an offer that prace.cz or an employer subdomain links to is matched to its Jobs.cz key. titans.cz uses `titans.cz:<reference code>`. Every other URL is used as-is, without its query string, so an offer shared by two sources is counted once. Jobs.cz and Profesia.cz offers both use this canonical id (build 0.1.60). Before that, their ids were prefixed with the source name, so the same posting could be counted twice.

The key-value store keeps the set of IDs of offers written to Notion, capped at 20,000 entries. Only IDs not in that set move on to the next step. Offers rejected by the filters, or whose Notion push failed, are not stored, so they are checked again on the next run (build 0.1.60).

### 4. Filter for relevance (`filters.ts`)

An offer is kept when:
- at least one include keyword appears in the title (case-insensitive, whole word), and
- no exclude keyword appears in the title.

Filters are chosen by the user in the input: eight keyword groups (Data and BI, Backend and frontend, QA and testing, DevOps and cloud, Security, IT support, Project and product management, SAP and ERP), each switched on or off, plus free-text custom keywords and exclude keywords. There are no built-in exclude words. Matching is on the title only, so "Senior Data Analyst" passes "Data Analyst" unless the user excludes "senior".

The Data and BI group includes role phrases and tool names: data architect, data platform, data consultant, data specialist, data governance, data quality, analytics engineer, ML engineer, AI engineer, AI developer, ML developer, agentic, agentic AI, machine learning, DWH, Databricks, Snowflake, BigQuery, SQL. Build 0.1.50 added the AI developer, ML developer and agentic terms. The Backend and frontend group gained software engineer, software developer, software architect, low code developer and low-code developer (build 0.1.50). A bare "developer" is deliberately not a keyword, because it would match "Sales developer" and similar non-IT roles. Matching is by whole phrase, so combinations such as "AI developer" need their own entry. Offers already in the seen list are not re-checked, so new terms only apply to offers not yet seen. Bare "data" and bare "AI" were left out as too broad for title matching.

City filter (builds 0.1.37 and 0.1.38): the `cities` input (empty means no filter) keeps an offer only when its location contains one of the chosen cities, ignoring case and accents. Offers with no location always pass, so they are never lost to the filter. Remote and home-office offers also pass any city filter. The input default is `Praha`, and the alias table in `filters.ts` treats Prague as Praha. Empty `cities` means no filter. The check runs on every source, after dedup and before the keyword filter. Since build 0.1.80, cocuma.cz is no longer narrowed by a city parameter on the site. Its listing is read by phrase only, and each offer passes the same `matchesCity` check as every other source before it counts toward `maxItemsPerSource`. The run log reports how many offers the city filter removed.

### 5. Store and push

- Each kept offer is saved to the Actor's default dataset, so the results can be inspected in Apify Console.
- Each new offer is added to Notion as a new page through `POST /v1/pages`, using the database ID from the input and the token from `NOTION_TOKEN`. If either is missing, the Notion step is skipped and the log says so. Requests are spaced about 350 ms apart. A 429 (rate limited) response is retried up to 5 attempts in total, using the Retry-After header when Notion sends it and exponential backoff otherwise (build 0.1.60).

## Notion setup

1. Create an integration at notion.so/my-integrations and copy its secret token.
2. Create a database with these properties (names must match exactly): **Name** (title), **Company** (text), **Location** (text), **Salary** (text), **Source** (text), **URL** (url), **Query** (text), **Scraped** (date).
3. Share the database with the integration: open the database, choose Share, and invite the integration.
4. Copy the database ID from the database URL.
5. Add the token as a secret environment variable named `NOTION_TOKEN` in Apify Console (Actor settings, environment variables), and enter the database ID as a normal input. Do not paste the token in chat.

## Limitations and next steps

- Build 0.1.80 (19 Dec 2026, build ID ePczMqZXjGGZ5mLQ1, SUCCEEDED, not tagged latest): cocuma.cz uses the global `cities` filter only. `src/sources/cocuma.ts`: no city URL parameter; page 1 is `/jobs/?q=`, later pages `/jobs/page/N/?q=`; `matchesCity` runs before an offer counts toward the cap; duplicates dropped by URL per query; reading stops at an empty page; bounded by `cocumaMaxPages`. `src/main.ts`: `cocumaCities` no longer used (warning logged if set); cocuma call is `runCocuma(searchQueries, cocumaMaxPages, sourceLimit, cities)`. Tests: 11 mocked cocuma tests in a sandbox copy (empty cities, Praha and Prague, Karlín district without the word Praha, Brno, mixed cities, remote and unknown locations, duplicates, non-matching page 1 followed by matches on page 2). These tests are not yet in the Actor repository. The existing Titans test still fails on its reference-ID expectation, as before. Trade-off: one listing page by default, so a Prague search may return few offers. No live run yet.

- junior.guru and datatalk.cz have run live in the 19 Nov run; the database holds 6 and 9 of their rows. Some junior.guru postings link to other platforms (LinkedIn, profesia.sk), which is expected because the site aggregates them.
- Jobs.cz company, location and salary are often empty in the dataset. Several Notion rows are missing company or location, and some postings appear under more than one source (ACEMA, Mercedes-Benz, FLO).
- Build history: 0.1.1 and 0.1.2 failed, 0.1.3 was the first working build, 0.1.4 failed on a TypeScript error (`fetchText` not defined in `src/main.ts`), and 0.1.5 to 0.1.12 succeeded.
- The custom scrapers for the other portals in `sources-list.md` are not built. They need selectors checked against the live pages, one site at a time.
- The schedule (twice a day) is not created yet. It should be added after one successful manual run and a successful Notion test.
- Local tests: run `npm test` in the project folder. The tests use saved HTML, so they do not depend on live sites.

## How to run

1. Copy the project folder locally and run `npm install`.
2. Run `npm test`.
3. Build and run the Actor in Apify Console with a small `maxItemsPerSource` (5 to 10) first, and enable only one or two keyword groups.
4. Check the dataset, then the Notion database.
5. When the output looks right, add the twice-daily schedule.

## titans.cz and join.titans.eu

Two Titans listings are read by `src/sources/titans.ts`, both opt-in through the `sources` input (`titans.cz`, `join.titans.eu`). Both are in the default list since build 0.1.20.

- **titans.cz (job offers):** listing `https://www.titans.cz/cs/nabidky-prace`, then each detail page. The detail page carries a schema.org `JobPosting` JSON-LD block, which sits inside `@graph`. The parser reads title, reference code (`identifier.value`, stable id `titans.cz:<code>`), location and salary. Filled offers ("Úspěšně obsazen") are skipped. Salary is taken from the displayed monthly range; the JSON-LD unit is per day and is not used.
- **join.titans.eu (freelance projects):** listing `https://join.titans.eu/cs?text=`, detail pages at `join.titans.eu/cs/<slug>-<refcode>`. The displayed salary is monthly (for example 140 000 to 160 000 Kč, or EUR); the JSON-LD `baseSalary` is per man-day and would give the wrong figure, so the monthly text is used instead (build 0.1.19).

**Test results**

- Checked by hand (22 Nov): 6 of the 25 join.titans.eu projects on the first listing page, all marked filled. No open project has been seen yet, so it is not confirmed that the parser handles an open one.

**Known gaps**

- join.titans.eu offers are still labelled `source: titans.cz` by `titans.ts`. Selecting only `join.titans.eu` also returns titans.cz offers from the same run, because both listings come from one runner. Per-site labels and switches are not implemented yet.
- Pagination reads listing pages 1 to 8 (`runTitans`, build 0.1.32). Titans lists 8 or more pages, so the cap of 8 covers most of its listing. join.titans.eu lists 120+ pages, so only the first 8 are read for it too. Coverage beyond page 8 is not implemented.
- The titans.cz company is always "TITANS"; the end client is not named on the page.
- The Data and BI group is on by default in the input schema and filters out Titans offers that do not contain its keywords. Test runs turn it off.

**Build history (since 0.1.12)**

- 0.1.13: SUCCEEDED (21 Nov 2026).
- 0.1.14: FAILED. TypeScript errors: `parseTitansListing` and `parseTitansDetail` were declared twice in `src/sources/titans.ts`.
- 0.1.15: SUCCEEDED, after removing the duplicate functions.
- 0.1.16: SUCCEEDED, after reading JobPosting from `@graph`. First working Titans test.
- 0.1.17: not used.
- 0.1.18: SUCCEEDED, with join.titans.eu added as a listing source.
- 0.1.19: SUCCEEDED, with monthly salary parsing for join.titans.eu.
- 0.1.20: SUCCEEDED, with `titans.cz` and `join.titans.eu` in the default `sources` list.
- 0.1.22 to 0.1.24: intermediate builds during the Notion token work (22 Nov 2026).
- 0.1.23: used for the Notion test runs below.
- 0.1.25: SUCCEEDED (22 Nov 2026), Notion push tested (see below).
- 0.1.26 and 0.1.27: rename builds. - 0.1.27 SUCCEEDED (23 Nov 2026) with the Actor name `all-czech-it-jobs-to-notion`.
- 0.1.28 SUCCEEDED (23 Nov 2026): rebuild after the docs update.
- 0.1.30: comment fix in `src/main.ts` (datatalk.cz and junior.guru are active; the runner files exist).
- 0.1.31: SUCCEEDED (23 Nov 2026). Source not reviewed in this session; the build log confirms the image was pushed.
- 0.1.37 (29 Nov 2026): SUCCEEDED. City filter (`cities` input) added for all sources; `cocumaCities` added for cocuma.cz's listing.
- 0.1.77 (15 Dec 2026): SUCCEEDED. Default `sources` in the input form has 15 boards.
- 0.1.78 (15 Dec 2026): SUCCEEDED. Default `sources` has 19 boards (asociace.ai, jenprace.cz, dobraprace.cz, mpsv.cz and hitprace.cz added). `cities` default is Praha. Input schema change only.
- 0.1.79 (15 Dec 2026): SUCCEEDED. Rebuild of the same version, now tagged `latest`. No code change from 0.1.78.

- Shipped in 0.1.41 (30 Nov 2026): canonical ID matches `/pd/<number>` on any jobs.cz subdomain (`src/canonical.ts`). The `sources` input has no enum; the Console form shows a free list, and the seven source names are accepted (0.1.40 failed on `items.enum`).

**Notion test runs (22 Nov 2026, titans.cz only, 5 items)**


## Token input removed and build 0.1.43 (4 Dec 2026)

- The `notionToken` input field was removed (revision 3fd12abc23f7c56f). `NOTION_TOKEN` is now read only from the secret environment variable. The `Input` type, `src/main.ts`, and the input schema no longer mention a token input.
- Build 0.1.42 FAILED: TypeScript reported 20 errors in `cocuma.ts`, `datatalk.ts`, `junior-guru.ts` and `titans.ts`, all `Cannot find module 'cheerio'`. `cheerio` had only come in as a transitive dependency of `@crawlee/cheerio`, which the build did not install.
- Fix (revision d62916753a76abb8): `"cheerio": "^1.0.0"` added as a direct dependency in `package.json`.
- Build 0.1.43 SUCCEEDED (4 Dec 2026): TypeScript errors cleared.

## startupjobs.cz, cooljobs.eu (4 Dec 2026, builds 0.1.44 and 0.1.45)


## Keyword filter required for every source (builds 0.1.48 and 0.1.49, 4 Dec 2026)

- `src/filters.ts` (revision 086d908f50d4e79f): an empty keyword list no longer keeps every offer. Every source needs at least one enabled keyword group or custom keyword to match the title, and this applies to jobsik.cz, cocuma.cz, startupjobs.cz and cooljobs.eu as well as the others. The Data and BI group is on by default.

## Sources added (17 Nov 2026, status updated 20 Nov 2026)

- **junior.guru** (`src/sources/junior-guru.ts`): parses `https://junior.guru/jobs/`. Each card is `li.jobs-item`; the title link is `a.jobs-title-link`, the company is the first `strong.jobs-info-item`, and the location is the `.jobs-info-item` with a geo icon. The page aggregates Jobs.cz postings, so it overlaps with the Jobs.cz Store Actor.
- **datatalk.cz** (`src/sources/datatalk.ts`): parses `https://www.datatalk.cz/datajobs/`. The page is server-rendered; companies are `article.h-feed` and jobs are `li.h-entry`. One fetch serves every query, filtered by title, company, and location.

## Testing

Parsers were checked against saved HTML (`datatalk.html`, `junior.html`): datatalk gives 42 offers, junior.guru gives 268, with no duplicate ids within either page.
