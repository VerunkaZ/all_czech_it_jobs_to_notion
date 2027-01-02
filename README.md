# Czech IT & Data jobs to Notion (all-czech-it-jobs-to-notion)

A TypeScript Apify Actor that collects and normalizes Czech IT and Data job listings, filters them by role and location, deduplicates results, and optionally writes matching offers to Notion. The GitHub source describes the current implementation; deployed Apify builds and live source availability are tracked separately.

## First run

Select only sources you are authorized to use. For example, choose Praha, Data and BI, and a cap of three offers per source. Review the selected sources before starting. The default selection lists 31 IDs across 30 runner groups (both Titans selections share one runner). Platform usage and paid child Actors can incur charges even when no offers match. The offer cap does not limit those charges.

For a dataset-only run, use an environment without Notion credentials. Clearing the database field alone does not disable a connection configured through environment variables. Never put tokens in input JSON.

The **Job metadata** output links to the default dataset. Each result includes the original listing URL. The [dataset schema](.actor/dataset_schema.json) describes the fields. Here is a synthetic row.

```json
{
  "id": "https://example.org/jobs/42",
  "source": "jobs.cz",
  "title": "Data Analyst",
  "company": "Example Company",
  "location": "Praha",
  "salary": null,
  "url": "https://example.org/jobs/42",
  "query": "data analyst",
  "scrapedAt": "2026-12-27T09:34:52.000Z"
}
```

With Notion configured, the Actor saves available descriptions in job cards only. A card can contain just metadata and the link. If results are missing, check [the run log](DOCUMENTATION.md#logs-and-troubleshooting) for source failures, collection limits and description coverage. Include the run ID, build, source and a redacted error when reporting a problem.

## Sources

The repository input schema defaults to 31 source selections across 30 runner groups, because both Titans selections share one runner and budget. The default cap is five relevant offers per source; adapters may download up to ten times that many raw rows while looking for relevant ones.

| Collection method            | Selections                                                                                                                                                                                |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Apify Store Actors           | Jobs.cz, Profesia.cz, StartupJobs.cz, LinkedIn, Glassdoor                                                                                                                                 |
| Official API / open data     | Jooble, MPSV, Lever and Greenhouse (five configured employer boards each)                                                                                                                 |
| Public RSS and native detail | ITjobs.cz                                                                                                                                                                                 |
| Direct native listings       | GetJob.cz, Manpower IT, Atmoskop, Contractors                                                                                                                                             |
| Custom parsers               | junior.guru, DataTalk, Titans, join.titans.eu, Jobsik, Cocuma, CoolJobs, Jobstack, Prace-brigady, Jenfirmy, Prace.katalog, Asociace AI, Jenprace, Dobraprace, Hitprace, Inwork, Tip-prace |

The [source inventory](sources-list.md) also tracks integrations outside the regular defaults. Indeed is a separate, authorized JSON export import, not a crawler. A listed or implemented source is not proof of access permission, availability or complete retrieval. Confirm permission for the intended collection and storage before running a source.

The optional `proxyConfiguration` input enables the automatic Apify **datacenter** proxy only for direct public sources listed in `proxySources` (empty by default), plus StartupJobs through its supported `proxyConfiguration` child input when listed. Custom proxy URLs, other groups and country selection are rejected. Notion, Jooble and official APIs never use it; the Glassdoor child Actor (`valig/glassdoor-jobs-scraper`) takes no proxy input. Inwork and Tip-prace are eligible direct sources like the others. When a description page linked from Asociace AI, DataTalk or junior.guru refuses a direct request, the resolver retries once through the proxy if that source is listed in `proxySources`. A proxy failure does not fall back to a direct request.

Atmoskop and Contractors are included for the operator's authorized use. Their pipelines have been tested with simulated listings and detail pages. Hosted access and coverage remain unverified. Saved inputs keep their explicit selections.

Lever reads published vacancies through the official [Postings API](https://github.com/lever/postings-api). The configurable employer-board list starts with Oddin.gg, Quantlane, Ataccama, Keboola and Integrators services; each board specifies the site slug, company name and global/EU instance. There is no separate location restriction, query keyword or Prague-only input on the API. Existing shared city and title filters apply, and a single source limit covers all five boards. The full description combines the opening/body, structured lists and closing sections; the parent dataset remains metadata-only. Deployment of the current repository revision has not been verified.

Greenhouse reads public employer Job Board API descriptions (`content=true`) from Similarweb, Everpure, Second Foundation, Bloomreach and Capco, with an extensible board-token input. Both the public global and EU job link formats are recognized. The same city/title filters and total source cap apply, including jobs with more than one explicit office location. No login, application endpoint or private jobs are used. Deployment of the current repository revision has not been verified.

ITjobs uses the operator's [public RSS feed](https://www.itjobs.cz/cz/rss/) for discovery, then the native detail for the complete duties, requirements and benefits; the RSS text alone is incomplete. Manpower IT reads only observed public native listing and detail URLs. Both use the shared filters and one source cap, preserve the source-specific vacancy ID and exclude recruiter contact details. End employers are not guessed when the recruiting agency does not identify them. Browser markup and synthetic pipeline tests were verified; Actor-style public HTTP transport and deployment are not yet verified. Consult the source inventory for scope and reuse conditions.

## How it works

```mermaid
flowchart TD
    A[Run up to two selected sources at a time] --> B[Validate and apply shared city/title filters]
    B --> C[Cross-source identity dedupe]
    C --> D[Skip seen and existing Notion URLs]
    D --> E[Apply per-source retained-offer cap]
    E --> F{Notion configured and not preview?}
    F -->|Yes| G[Enrich descriptions and recheck identities]
    G --> H[Push metadata for new offers to the dataset]
    H --> I[Create Notion pages and verify long descriptions]
    I --> J[Save completed descriptions as seen]
    F -->|No| K[Push metadata to the dataset only]
```

Source adapters may apply their own filters, request limits, and result limits before the shared pipeline. The parent cap is applied after shared city/title filtering, identity deduplication, and checks for previously seen or existing Notion offers (except unique existing pages explicitly selected for backfill). With backfill enabled, the same limit applies independently to new offers and existing cards considered for repair. This does not expand upstream searches. The cap limits retained offers, not requests: source calls, query/location searches, pagination, and detail fetches can still make a run slow. Up to two source runners can collect at once. Each finished source is enriched and written to Notion (and pushed to the dataset) through a serialized queue while collection continues, so an interrupted run keeps the sources that already completed; the first source to finish wins a cross-source duplicate, and a later copy is not written again. Missing fields are left empty. Deduplication uses offer IDs (including canonical URLs where supported), exact URLs already in Notion, and a key-value store of up to 20,000 IDs. Different URLs for the same vacancy can still produce duplicates; this is not semantic matching by employer and title.

## Input and defaults

| Field                                                                                                                                                | Purpose                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sources`                                                                                                                                            | Select sources; the Console schema defaults to the 31 selections above (30 runner groups).                                                                                                                                                                                                                      |
| `leverBoards`                                                                                                                                        | JSON array of employer boards (`site`, `company`, `region`: `global` or `eu`); defaults to the five verified public boards.                                                                                                                                                                                     |
| `greenhouseBoards`                                                                                                                                   | JSON array of employer boards (`token`, `company`); defaults to the five verified public boards.                                                                                                                                                                                                                |
| `searchQueries`                                                                                                                                      | Upstream searches used by relevant adapters. Code defaults: data engineer, data analyst, python, machine learning, bi developer. Supported by the Input type/runtime, but not exposed as a field in the current Console input schema.                                                                           |
| `groupDataBi`, `groupBackendFrontend`, `groupQaTesting`, `groupDevopsCloud`, `groupSecurity`, `groupItSupport`, `groupProjectProduct`, `groupSapErp` | Title keyword groups; Data and BI is the Console default. When the Actor receives no group flags and no custom keywords, it applies the Console role defaults as a fallback.                                                                                                                                    |
| `customKeywords`, `excludeKeywords`                                                                                                                  | Additional title include/exclude phrases. A title must match at least one enabled include phrase.                                                                                                                                                                                                               |
| `maxItemsPerSource`                                                                                                                                  | 1–500, default 5. Caps new relevant offers per source after shared filtering; raw downloads are capped at ten times this value. Opt-in backfill has a separate allowance of the same size. Existing adapter search limits apply unless overridden below.                                                        |
| `maxItemsPerQuery`                                                                                                                                   | Optional integer 1–500. Limits candidates per distinct search term on supported sources. Five terms at 5 allow up to 25 candidates per source before shared filtering. Can increase paid requests. Leave unset to keep the previous search behavior.                                                            |
| `maxCollectionSeconds`                                                                                                                               | Optional positive integer. Stop starting new collection requests after this many seconds. In-flight work may finish later.                                                                                                                                                                                      |
| `maxCollectionRequests`                                                                                                                              | Optional positive integer. Each explicit listing or detail request during collection and each child Actor start counts once across all sources.                                                                                                                                                                 |
| `cities`                                                                                                                                             | Console and runtime default Praha. Empty means no city restriction. Prague and recognized district aliases match; unknown locations and remote-only labels pass. Hybrid or multi-city locations must include a selected city; a known nonmatching city is not accepted solely because home office is mentioned. |
| `notionDatabaseId`                                                                                                                                   | Fallback database ID for Notion.                                                                                                                                                                                                                                                                                |
| `indeedExport`, `indeedExportWriteToNotion`                                                                                                          | Authorized Czech JSON export, preview by default. A nonempty export runs independently of normal sources.                                                                                                                                                                                                       |

**Jobs.cz** searches each selected city first (default `Praha`) with details enabled. If slots remain, it searches without a city to find remote jobs and jobs with no listed workplace. The shared city filter still applies. An empty `cities` list runs only the unrestricted search. With one city and five search terms this can mean up to ten paid child calls, subject to the collection budget. Profesia searches by term without a city parameter.

**Jobstack** reads up to two pages per mapped category. It looks for a separate title, employer and workplace on the card before using the older text parser. Missing locations pass the city filter. Check the original listing before assuming that a blank workplace means Prague or remote.

Both collection limits are off by default. When either prevents further work, the log reports `RUN_COLLECTION` as `incomplete`. The Actor still processes collected offers, fetches descriptions for selected offers and delivers them. These limits cannot guarantee a final run time or price.

Saved run input overrides defaults. If the Actor receives neither role groups nor custom keywords, it uses Data and BI, the Console custom keywords and the default senior exclusion. An explicit exclusion list, including an empty one, takes precedence. The parent applies the per-source cap after city, title, deduplication, seen-ID and existing-Notion checks. Upstream search limits and source-specific candidate budgets can still prevent relevant offers from being discovered.

LinkedIn and Glassdoor issue one child search per query/location pair until the relevant-offer cap is filled or ten times as many raw rows have been downloaded. LinkedIn searches a city named in both Czech and English (Praha/Prague) only once and runs the queries for one city in parallel waves of up to four; Glassdoor searches in sequence. Duplicate and irrelevant rows consume only the raw allowance. LinkedIn descriptions come only from the child dataset. Glassdoor descriptions come from the child dataset's HTML `description` field, converted to plain text, and city names are sent in English (Praha becomes Prague) because the Czech spelling returns no rows. With no cities, they use Czech Republic. These are not single combined searches. Glassdoor is intended only for the internally authorized use described by the operator.

## Notion and secrets

- Set `NOTION_TOKEN` as a secret environment variable and `notion_database_id` as the database ID (or provide `notionDatabaseId`).
- Jooble uses `JOOBLE_API_KEY`; Apify uses `APIFY_TOKEN` (legacy `Apify` is accepted when the standard variable is unset).
- Never store tokens in source, input JSON or documentation.

When writing to Notion, the Actor first checks the required property types and the selected Source options. A failed check stops collection before paid searches.

Use [the Notion setup guide](NOTION-PAGE.md) for exact property types and page layout. The parent dataset contains metadata, not description text. When Notion is configured, the Actor attempts to enrich matching new offers with a description, using a recognized source-provided text or a supported public detail page. On a matching detail page, a single marked description can extend the exact structured introduction with further sections. Ambiguous matches keep the original text. The Actor normally follows at most one HTTP redirect. For Jobs.cz, a second is allowed only if the first stays on jobs.cz or www.jobs.cz, or the second stays on the same origin as the first destination. No browser rendering is implemented. Missing or unverifiable descriptions still allow the normal metadata card to be created; full-text coverage is not guaranteed. Child Actor datasets are independent and may retain their own outputs.

For cards without text, check `DESCRIPTION_COVERAGE` in the run log. Its `missingReasons` counts distinguish missing text, a detected preview, an oversized detail response and a failed fetch.

The original URL is kept. Open the Name cell's page to view the description toggle. The optional Job Description URL property is left untouched. The database `Source` property must be a Select with an option matching each source ID. Short descriptions are included in page creation; descriptions exceeding the inline block or payload limit are appended in batches and checked by reading the text and original link back from the same toggle. Interrupted or unverified writes require manual review. A page may be created without a description, but the database has no explicit pending marker; existing-URL deduplication means normal runs will not retry it. Use opt-in `descriptionBackfill` for an existing empty page. An existing-URL read failure aborts the run; individual source and page-write failures are logged and later work can continue.

## Run locally or on Apify

Use Node.js 24 and npm for the same major version as the Dockerfile. The patched HTML dependencies require Node.js 22.12 or newer for synchronous ESM loading. An Apify account is needed for hosted runs and Store Actors. Notion integration is optional.

```sh
npm ci
npm run build
npm test
```

GitHub Actions runs the build, tests, lint, formatting checks and both production and full dependency audits. To use the CI network guard locally, run `NODE_OPTIONS=--import=./test/offline.mjs npm test` in a POSIX shell. The test suite contains parser and payload checks; see [PROGRESS.md](PROGRESS.md) for verified historical results and the current review status.

Use [the log guide](DOCUMENTATION.md#logs-and-troubleshooting) to compare collection time, request counts, reported child costs and cards with text by source.

For an authorized live smoke test, use a small cap (5–10), explicitly select sources, cities and title groups, then inspect the parent dataset, source-quality logs and (if enabled) Notion cards. Scheduling is configured separately in Apify; the source itself does not establish a twice-daily schedule.

## Project structure

| Path                                                                    | Responsibility                                                          |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `src/main.ts`                                                           | Source dispatch, shared pipeline, manual Indeed import, quality reports |
| `src/sources.ts`                                                        | Store Actor adapters and description enrichment                         |
| `src/sources/`                                                          | Custom source adapters and fetch helpers                                |
| `src/types.ts`, `src/offer-fields.ts`                                   | Input/offer contracts and normalized fields                             |
| `src/canonical.ts`, `src/dedup.ts`, `src/filters.ts`                    | Identity, seen IDs, city and title filters                              |
| `src/description.ts`, `src/page-description.ts`, `src/page-redirect.ts` | Description eligibility, extraction and controlled redirect handling    |
| `src/notion.ts`                                                         | URL lookup, page creation and verified description batches              |
| `.actor/`, `Dockerfile`, `package.json`, `tsconfig.json`                | Runtime and input configuration                                         |
| `test/`                                                                 | Parser, description, offer-field and integration-payload tests          |

## Documentation

- [Technical documentation](DOCUMENTATION.md): architecture, source behavior, limitations and engineering history.
- [Notion setup](NOTION-PAGE.md): database mapping and description layout.
- [Progress and verification](PROGRESS.md): dated checkpoints and unresolved items.
- [Source inventory](sources-list.md): tracked source catalogue.

The 20 December 2026 Apify build 0.1.92 is a historical checkpoint, not a claim that the current GitHub revision has been deployed or validated live. See [PROGRESS.md](PROGRESS.md) for branch-specific verification.

### Description reliability and backfill

The shared pipeline keeps meaningful URL query parameters and fragments and deduplicates known posting identities and verified redirected detail URLs. It preserves source-native description text and avoids unnecessary second requests when a complete text is already available. Text is stored in the offer page body followed by the original URL; the main Apify dataset contains metadata, not the description. If no description is available, a metadata-only page can still be created; it is not visibly labelled pending, and is not marked seen in the key-value store. The existing page URL nevertheless suppresses it from normal runs, so opt-in backfill is needed to retry an empty page.

`descriptionBackfill` is off by default. When explicitly enabled, it fills only an empty existing Notion page matched by a unique verified URL, verifies the written blocks, and never modifies page properties or existing content. Nonempty pages, legacy generated placeholders and conflicting matches require separate review. See [verification notes](PROGRESS.md) for the scope of the available evidence.
