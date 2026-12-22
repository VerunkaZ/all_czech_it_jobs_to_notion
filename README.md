# Czech IT & Data jobs to Notion (all-czech-it-jobs-to-notion)

A TypeScript Apify Actor that collects and normalizes Czech IT and Data job listings, filters them by role and location, deduplicates results, and optionally writes matching offers to Notion. The GitHub source describes the current implementation; deployed Apify builds and live source availability are tracked separately.

## Sources

The repository input schema defaults to 26 distinct sources. Saved inputs may still use `join.titans.eu` as an alias for `titans.cz`. Both IDs share a single runner and budget.

| Collection method            | Selections                                                                                                                                                             |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Apify Store Actors           | Jobs.cz, Profesia.cz, StartupJobs.cz, LinkedIn, Glassdoor                                                                                                              |
| Official API / open data     | Jooble, MPSV, Lever and Greenhouse (five configured employer boards each)                                                                                              |
| Public RSS and native detail | ITjobs.cz                                                                                                                                                              |
| Direct native listings       | GetJob.cz, Manpower IT                                                                                                                                                 |
| Custom parsers               | junior.guru, DataTalk, Titans, join.titans.eu, Jobsik, Cocuma, CoolJobs, Jobstack, Prace-brigady, Jenfirmy, Prace.katalog, Asociace AI, Jenprace, Dobraprace, Hitprace |

The [source inventory](sources-list.md) also tracks integrations outside the regular defaults. Indeed is a separate, authorized JSON export import, not a crawler. Legacy Inwork and Tip-prace are excluded from the defaults. A listed or implemented source is not proof of access permission, availability or complete retrieval. Confirm permission for the intended collection and storage before running a source.

An unactivated Atmoskop candidate is proposed for explicit selection only; its observed browser markup is supported, but direct Actor-style HTTP retrieval remains unverified before adding it to the default list. See [the proposal checkpoint](PROGRESS.md). Contractors is another review-only candidate for explicit JSON selection; no default activation.

Lever reads published vacancies through the official [Postings API](https://github.com/lever/postings-api). The configurable employer-board list starts with Oddin.gg, Quantlane, Ataccama, Keboola and Integrators services; each board specifies the site slug, company name and global/EU instance. There is no separate location restriction, query keyword or Prague-only input on the API. Existing shared city and title filters apply, and a single source limit covers all five boards. The full description combines the opening/body, structured lists and closing sections; the parent dataset remains metadata-only. The implementation is not yet deployed to Apify.

Greenhouse reads public employer Job Board API descriptions (`content=true`) from Similarweb, Everpure, Second Foundation, Bloomreach and Capco, with an extensible board-token input. Both the public global and EU job link formats are recognized. The same city/title filters and total source cap apply, including jobs with more than one explicit office location. No login, application endpoint or private jobs are used. The repository implementation is not yet deployed to Apify.

ITjobs uses the operator's [public RSS feed](https://www.itjobs.cz/cz/rss/) for discovery, then the native detail for the complete duties, requirements and benefits; the RSS text alone is incomplete. Manpower IT reads only observed public native listing and detail URLs. Both use the shared filters and one source cap, preserve the source-specific vacancy ID and exclude recruiter contact details. End employers are not guessed when the recruiting agency does not identify them. Browser markup and synthetic pipeline tests were verified; Actor-style public HTTP transport and deployment are not yet verified. Consult the source inventory for scope and reuse conditions.

## How it works

```mermaid
flowchart TD
    A[Source discovery] --> B[Normalize and validate]
    B --> C[Shared location, title and identity filters]
    C --> D[Deduplicate and cap relevant offers per source]
    D --> E[Cross-source identity checks]
    E --> G{Notion configured and not preview?}
    G -->|Yes| H[Attempt description enrichment and recheck identity]
    H --> F[Parent dataset: metadata]
    F --> I[Create or recover Notion page with available text]
    I --> J[Read back description and persist complete IDs]
    I --> P[Keep incomplete or missing offers pending]
    P --> H
    G -->|No| K[Dataset only]
```

Source adapters may apply additional filters before the shared pipeline. Missing fields are left empty. Deduplication uses offer IDs (including canonical URLs where supported), exact URLs already in Notion, and a key-value store of up to 20,000 successfully written IDs. Verified employer-detail aliases persist in destination-specific named storage and are reused only while the matching original Notion page still exists. Unverified different URLs can still produce duplicates; this is not semantic matching by employer and title.

## Input and defaults

| Field                                                                                                                                                | Purpose                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sources`                                                                                                                                            | Select source IDs. Lever (`lever.co`) and Greenhouse (`greenhouse.io`) use internal employer lists unless overridden.                                                                                                                         |
| `leverBoards`                                                                                                                                        | JSON array of employer boards (`site`, `company`, `region`: `global` or `eu`); defaults to the five verified public boards.                                                                                                                   |
| `greenhouseBoards`                                                                                                                                   | JSON array of employer boards (`token`, `company`); defaults to the five verified public boards.                                                                                                                                              |
| `searchQueries`                                                                                                                                      | Upstream searches used by relevant adapters. Code defaults: data engineer, data analyst, python, machine learning, bi developer. Edit Search Queries in the Console. This does not replace title filters.                                     |
| `groupDataBi`, `groupBackendFrontend`, `groupQaTesting`, `groupDevopsCloud`, `groupSecurity`, `groupItSupport`, `groupProjectProduct`, `groupSapErp` | Title keyword groups; only Data and BI is selected by default in the Console schema.                                                                                                                                                          |
| `customKeywords`, `excludeKeywords`                                                                                                                  | Additional title include/exclude phrases. A title must match at least one enabled include phrase.                                                                                                                                             |
| `maxItemsPerSource`                                                                                                                                  | Range 1–500, default 5. A maximum on retained source offers, not a guarantee of matching or written offers, nor a request-count limit.                                                                                                        |
| `maxItemsPerRun`                                                                                                                                     | Range 1–1,000, default 500. Total retained candidates processed across all sources, including pending recovery.                                                                                                                               |
| `cities`                                                                                                                                             | Console default Praha. Empty means no city restriction. Prague and recognized district aliases match; unknown locations and remote-only locations can pass. A known nonmatching city is not accepted solely because home office is mentioned. |
| `notionDatabaseId`                                                                                                                                   | Fallback database ID for Notion.                                                                                                                                                                                                              |
| `indeedExport`, `indeedExportWriteToNotion`                                                                                                          | Authorized Czech JSON export, preview by default. A nonempty export runs independently of normal sources.                                                                                                                                     |

Console and local runs read the same defaults from `.actor/input_schema.json`. Explicit saved values take precedence, including false and empty lists. A build does not rewrite saved task inputs. Review them before a run. See [Apify input defaults and prefill](https://docs.apify.com/actors/development/actor-definition/input-schema/specification/v1). The shared retained-offer cap is applied after validation, location and title filtering, and identity checks. Adapters still have their own bounded request and discovery limits. A global cap interleaves relevant candidates across sources and gives pending recovery a turn alongside fresh offers. The discovery request budgets remain separate. A source may return fewer matching offers than the configured cap; the discovery status distinguishes bounded or incomplete results from confirmed empty results where the adapter reports it.

LinkedIn and Glassdoor issue one child search per query/location pair, in sequence, with the remaining source budget. With no cities, they use Czech Republic. These are not single combined searches; the integrations have not been verified by a live run in this review. Glassdoor is intended only for the internally authorized use described by the operator.

## Notion and secrets

- Set `NOTION_TOKEN` as a secret environment variable and `notion_database_id` as the database ID (or provide `notionDatabaseId`).
- Jooble uses `JOOBLE_API_KEY`; Apify uses `APIFY_TOKEN` (legacy `Apify` is accepted when the standard variable is unset).
- Never store tokens in source, input JSON or documentation.

Use [the Notion setup guide](NOTION-PAGE.md) for exact property types and page layout. The parent dataset contains metadata, not description text. When Notion is configured, the Actor attempts to enrich matching new offers with a description, using a recognized source-provided text or a supported public detail page. It can follow at most one HTTP redirect. No browser rendering is implemented. A genuine excerpt creates a clearly labelled incomplete description; an offer with no text is deferred and retried. Full-text coverage is not guaranteed. Child Actor datasets are independent and may retain their own outputs.

The original URL is kept. Open the Name cell's page to view the description toggle. The Actor validates the readable Notion database schema and existing URL index before collection. `Source` may be a Select or Text property; the page payload uses the detected type. Individual source and page-write failures are reported using sanitized diagnostics. Do not overlap runs targeting the same database; this is an operational assumption, not an atomic lock.

## Run locally or on Apify

Requirements: Node.js 24 and npm. The Dockerfile uses Node.js 24 and preserves the SDK’s platform-specific optional dependencies. An Apify account is needed for hosted runs and Store Actors. Notion integration is optional.

```sh
npm ci
npm run build
npm test
```

Build and tests do not start a live collection run. The test suite contains parser and payload checks; see [PROGRESS.md](PROGRESS.md) for verified historical results and the current review status.

For an authorized live smoke test, use a small cap (5–10), explicitly select sources, cities and title groups, then inspect the parent dataset, source-quality logs and (if enabled) Notion cards. Scheduling is configured separately in Apify; the source itself does not establish a twice-daily schedule.

## Project structure

| Path                                                                    | Responsibility                                                               |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `src/main.ts`                                                           | Source dispatch, shared pipeline, manual Indeed import, quality reports      |
| `src/sources.ts`                                                        | Store Actor adapters and description enrichment                              |
| `src/sources/`                                                          | Custom source adapters and fetch helpers                                     |
| `src/types.ts`, `src/offer-fields.ts`                                   | Input/offer contracts and normalized fields                                  |
| `src/canonical.ts`, `src/dedup.ts`, `src/filters.ts`                    | Identity, seen IDs, city and title filters                                   |
| `src/description.ts`, `src/page-description.ts`, `src/page-redirect.ts` | Description eligibility, extraction and controlled redirect handling         |
| `src/notion.ts`                                                         | Database URL read, page creation, batched description write and verification |
| `.actor/`, `Dockerfile`, `package.json`, `tsconfig.json`                | Runtime and input configuration                                              |
| `test/`                                                                 | Parser, description, offer-field and integration-payload tests               |

## Documentation

- [Technical documentation](DOCUMENTATION.md): architecture, source behavior, limitations and engineering history.
- [Notion setup](NOTION-PAGE.md): database mapping and description layout.
- [Progress and verification](PROGRESS.md): dated checkpoints and unresolved items.
- [Source inventory](sources-list.md): tracked source catalogue.

The 20 December 2026 Apify build 0.1.92 is a historical checkpoint, not a claim that the latest GitHub revision has been deployed or validated live.

### Description reliability and backfill

The shared pipeline keeps meaningful URL query parameters and fragments and deduplicates known posting identities and verified redirected detail URLs. It preserves source-native description text and avoids unnecessary second requests when a complete text is already available. Text is stored in the offer page body followed only by the original URL; the main Apify dataset contains metadata, not the description. An incomplete description remains visible in Notion, with its identity queued for another attempt. An offer with no text remains in the metadata-only retry queue without creating an empty page.

`descriptionBackfill` is off by default. When explicitly enabled, it fills only an empty existing Notion page matched by a unique verified URL, verifies the written blocks, and never modifies page properties or existing content. New pending entries are retried automatically on later runs, even without rediscovery, subject to current filters and a bounded per-source retry limit. A verified, unchanged generated partial description is replaced only after the complete body has been written and read back. Manually edited, ambiguous or legacy nonempty cards require separate review. These repository changes are locally tested, not a deployed Apify build or proof that every source produces a description.
