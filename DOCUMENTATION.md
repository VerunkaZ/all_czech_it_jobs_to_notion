# all-czech-it-jobs-to-notion: technical documentation

This document separates the current repository implementation from historical engineering evidence. The output contract was verified offline on `refactor-reset` at `ff3828a`. It does not establish a deployed Apify build, live source availability, or end-to-end coverage. Build 0.1.92 is an earlier checkpoint.

## Architecture and configuration

All normal source runners produce `JobOffer` objects: `id`, `source`, `title`, `company`, `location`, `salary`, `url`, `query`, `scrapedAt` and optional `descriptionText`, `descriptionIssue` and `resolvedUrl`. The [Actor output](.actor/output_schema.json) links to the default dataset. Its [item schema](.actor/dataset_schema.json) allows a resolved URL alongside the original URL and excludes both description fields. Company, location and salary can be null. Apify [rejects the entire batch](https://docs.apify.com/storage/dataset-schema/validation) if any row fails validation. The orchestrator dispatches configured runners independently and performs shared validation, deduplication, filtering and optional Notion synchronization.

The repository input schema has 31 default source selections and a default cap of 5 retained offers per source (range 1–500). Titans and join.titans.eu share one runner, giving 30 runner groups, of which 28 are eligible for collection. The Console defaults to Data and BI and Praha. If the SDK supplies no group flags or custom keywords, the Actor applies the same default role group, custom keywords and senior exclusion. An explicit group flag or custom keyword list disables this role-default fallback; an explicit exclusion list, including an empty one, is respected. The code accepts `searchQueries` and supplies five default terms: data engineer, data analyst, python, machine learning and bi developer. That field is absent from the current input schema, so it is not a dedicated Console form control. Source search queries and final title-matching keywords are distinct.

The Notion token is read from the secret `NOTION_TOKEN`. Database ID resolution uses `notion_database_id`, then `notionDatabaseId`. `JOOBLE_API_KEY` supplies the Jooble API credential. The standard Apify SDK credential is `APIFY_TOKEN`; the runtime copies the legacy environment variable `Apify` to it only if the standard variable is absent. Never place tokens in input JSON, docs or source code.

### Source dispatch

| Source                         | Current implementation                                                                                                                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jobs.cz                        | Search selected cities first with `collectDetails: true`, then omit `location` if slots remain. Apply the shared city filter to both passes.                                                         |
| Profesia.cz                    | Child Actor, one query at a time, remaining source budget.                                                                                                                                           |
| StartupJobs.cz                 | Child Actor, all queries in one run, details/company enrichment off. The source limit caps the whole run and each keyword.                                                                           |
| LinkedIn                       | Sequential title/location pairs share a raw download cap. Empty cities use Czech Republic. The parent reads plain text from the child dataset and skips direct detail requests.                      |
| GetJob.cz                      | Direct IT listing response; native offers only, query matching in title/tags and shared city/relevance checks, up to five listing pages. An HTTP refusal or unexpected response is a source failure. |
| Cocuma                         | Custom parser, one listing page per query in the current dispatch; shared city filter. No separate current `cocumaCities` or `cocumaMaxPages` input.                                                 |
| Titans and join.titans.eu      | Shared custom runner; two listing families, up to eight listing pages per family, one accepted-offer budget. Both use the `titans.cz` source label. Selecting either can read both.                  |
| Jooble                         | Official API adapter; up to five distinct search terms and one request page per term.                                                                                                                |
| MPSV                           | Open-data adapter using recent vacancy data and municipality mapping.                                                                                                                                |
| Lever                          | Official public employer Postings API, one source budget across configurable boards; global and EU instances supported.                                                                              |
| Greenhouse                     | Official public employer Job Board API with full post content; one source budget across configurable boards.                                                                                         |
| ITjobs.cz                      | Operator-published RSS discovery with complete native detail.                                                                                                                                        |
| Manpower IT                    | Observed public listing and detail paths, preserving query-based vacancy IDs.                                                                                                                        |
| Jobstack                       | Read title, employer and locality from a single posting card when possible. Fall back to the link text, logo and legal suffix rules. Unknown locations pass the shared filter.                       |
| Other standard custom adapters | junior.guru, DataTalk, Jobsik, CoolJobs, Prace-brigady, Jenfirmy, Prace.katalog, Asociace AI, Jenprace, Dobraprace and Hitprace.                                                                     |

The full tracked catalogue is [sources-list.md](sources-list.md). Inwork and Tip-prace report `skipped` with reason `access_refused` without attempting a request. Glassdoor is intended only for the operator's internally authorized use. Inclusion in the catalogue does not establish permission to collect data.

A nonempty authorized Indeed export activates a distinct manual import path (no Indeed or other source crawler). It requires Czech country code, title and an eligible Indeed job URL; optional company, location and salary are mapped. It previews filtered results in the parent dataset unless `indeedExportWriteToNotion` is explicitly enabled. No public job-feed API is claimed.

### Lever API source

The [official Lever Postings API](https://github.com/lever/postings-api) exposes published postings; nonpublic jobs are not exposed. The read-only adapter uses the fixed global or EU API host, a validated employer slug and bounded JSON pagination (50 rows, at most five pages per board, maximum 20 boards). The default list contains Oddin.gg, Quantlane, Ataccama, Keboola and Integrators services. Every public job from those feeds is eligible for the existing shared city and keyword filters: no Prague-only upstream query, country hardcode or parallel city system. Multiple locations are retained, and remote-only offers with no fixed location use Remote. An empty shared city selection keeps the existing unrestricted location behavior.

Lever's combined description does not include its structured requirement and benefit lists or optional closing content. The adapter joins these parts into one plain-text body with line breaks and bullet points, and supports list-only postings. Malformed or incomplete descriptions are rejected, and URLs must match the configured Lever instance, board and posting UUID. Notion receives the full body and original URL via the shared writer; only metadata reaches the parent Apify dataset. A failed board stops without switching host or circumventing the response; a warning identifies that board, while healthy boards can still yield results. If every board fails, the source reports failure. This describes repository code only; deployed Actor version and saved live input have not been verified.

### Greenhouse Job Board API source

The [official API](https://docs.greenhouse.io/job-board.html) describes public published vacancies, with no authentication needed for GET listing requests; it expressly documents `content=true` as returning full job descriptions and associated offices. This technical access is not a blanket content-reuse licence. Only the fixed public API host and validated board tokens are used. The five initially configured boards are Similarweb, Everpure (token purestorage), Second Foundation (one canonical token, not the overlapping sfweb), Bloomreach and Capco. Responses are limited to 20 MB and 2,000 rows per board, must match the published total, and are not followed through redirects. A failed board is reported and skipped, without fallback against an access refusal. A complete failure stops the source; a healthy partial result remains available.

Each source posting retains the explicit location and additional office locations provided in that specific job post's metadata, rather than a company-wide office directory. An expressly exclusive primary location takes precedence. The shared location filter can match any explicitly listed city, not just Prague; no upstream geographic hardcode is used. Ambiguous country-only labels remain as supplied and are not converted into guessed cities. The content field supplies the entire post including any configured board introduction/conclusion; HTML entities are decoded and headings/list items are retained in a plain-text representation. Only recognized native Greenhouse job URLs matching board and ID are accepted, including the observed EU job host for Second Foundation. Prospect posts, malformed or explicitly truncated content are excluded. Application or candidate APIs are never called. One source cap spans all boards; shared title filters, dedup and Notion writer are unchanged. Metadata alone enters the parent dataset. The deployment and saved board configuration for the current repository revision have not been verified.

### ITjobs RSS and Manpower IT sources

ITjobs publishes an explicit public RSS endpoint, linked from its job-listing footer. It returns stable numeric GUIDs and detail URLs, but does not contain all sections of the advertisement. The adapter verifies the RSS channel title, requires GUID/path agreement, then opens the native HTTPS detail. A numeric detail redirect is accepted only once, on the same origin and with the same numeric posting ID. The native HTML must have the exact expected heading, reference number, three complete job-text sections (Popis, Požadavky, Nabídka), and consistent location. An incomplete layout is not promoted to a full-text job; recruiter metadata and forms are ignored. The agency is recorded as such, rather than inventing the undisclosed client.

Manpower IT supplies native listings under /hledam-praci/ and full details under /hledam-praci/detail-pozice/?id_position=ID. The adapter reads only exact matching native detail links and numeric pagination links actually present in the listing. It validates the detail title and application link pointing to the same ID, extracts the dedicated description container and explicit job location, and will not open the application link, favorite action, account route or third-party link. The stable identity includes id_position; distinct jobs must not collapse to the same query-free URL. Contact cards are not copied. The agency is identified rather than guessing an unnamed end employer.

Both sources use the existing shared city and relevance filters and have no Prague-specific input. Each scan is limited to 60 unique detail candidates and one common accepted-offer cap. Manpower listing requests are limited to five pages. Public transport is unauthenticated, with 10-second and 2-MB response limits and no retries or proxy fallback. Non-200 or unexpected redirect/response stops the source. Full source text is passed to the existing Notion writer, while the parent dataset contains metadata only. Tests verify the actual mocked Actor entry point, including two distinct query IDs, Brno filtering, entire body and original URL in Notion, with no external API calls. The browser-observed layout is current evidence, but standalone cloud terminal HTTP timed out; no live Actor run or deployment is claimed. Availability and reuse scope should be verified before an authorized run.

### Atmoskop and Contractors

Atmoskop native links can be collected from the public job overview and bounded pagination. The adapter accepts the observed native detail markup or an unambiguous JobPosting record and requires eligible description, title, employer and location, then uses shared filters and the existing Notion writer. No external careers or Jobs.cz links are imported by this adapter; no internal GraphQL, proxy or login is used. Synthetic tests validate the pipeline; the browser DOM contract was observed, but direct Actor-style HTTP transport has not been validated. Miton is not implemented: its career page is a talent scout and the curated AI links lead to a third-party service whose fallback robots policy disallows scraping.

Contractors publishes a six-card page with explicit next-page links. The adapter recognizes the source-specific active status, title, location, and the full detail article, omitting the application form. The anonymous end client is not guessed: the company field identifies Contractors as recruitment agency. Shared filters and deduplication apply; maximum five listing pages and 40 detail requests. Only observed public listing and detail paths are allowed, and redirects, refusals and unrecognized listing pages stop the source. Both sources are selected by default for the operator's authorized use. Their availability on Apify remains unverified.

### Shared pipeline

1. Before a Notion write run, check the eight property types and the Source select options for the selected active adapters. Both Titans IDs write `titans.cz`. If the check fails, stop before collecting. When credentials and a database ID are configured, read existing URL properties with pagination. A failed read stops the run instead of proceeding without this duplicate check. Missing, inconsistent or repeated [pagination cursors](https://developers.notion.com/reference/pagination) also stop collection. A valid continuation is followed even when a query page contains no results.
2. Load seen IDs and run at most two selected source adapters at a time, including those calling child Actors. Each free slot takes the next selected source. Restore registry order before deduplication. Notion writes remain sequential. Each runner can apply its own query, pagination, request or candidate limits; some child-Actor runners spend their budget on raw results before the shared filters. Unknown source IDs and per-source caps outside the integer range 1–500 fail before the Notion lookup or source requests.
3. Validate returned offer IDs, titles and HTTP(S) URLs, then apply shared city and title inclusion/exclusion filters. City matching supports Prague aliases/districts; unknown and remote-only locations pass, while hybrid or mixed locations must include a selected city.
4. Deduplicate across returned sources and queries, remove offers already seen in the key-value store or matched to an existing Notion URL (except unique existing pages explicitly selected for backfill), then apply the per-source cap separately to new offers and opt-in backfill candidates. A known page identified after a redirect also consumes a backfill slot. `SOURCE_QUALITY.backfillCandidates` counts candidates, including cards that already have text. Upstream search limits are unchanged. This cap does not bound HTTP requests, child-Actor calls, pagination, or detail requests, so a low cap does not necessarily make a run fast.
5. When Notion writing is enabled, enrich new matches and recheck their identities. Push the remaining metadata to the parent dataset before creating new Notion pages. Without Notion writes, publish metadata only. Small descriptions are included in the page-create request; larger descriptions are appended to a new toggle in bounded batches and read back for verification.
6. Offers with a verified description are marked seen. A metadata-only Notion page can still be created when its description is missing; that offer is not added to the seen-ID store, but the existing page URL suppresses it from normal runs. The opt-in `descriptionBackfill` path can fill a uniquely matched empty page. The seen-ID store remains bounded to 20,000 IDs.

ITjobs, Manpower IT and Cooljobs check the listing title and known identities before requesting a detail. Location is still checked after the detail. Opt-in backfill keeps known candidates eligible for inspection. ITjobs and Manpower IT still inspect at most 60 candidate positions each, including skipped entries.

Jobs.cz trims cities, removes blanks and exact duplicates, then runs the distinct search terms in order for each city. The final pass omits `location`. With no cities this is the only pass. For Q distinct terms and C distinct cities the upper bound is Q × (C + 1) child calls. For example, with five open slots and three eligible Prague IDs, the next call requests two rows. An early full quota can prevent later terms, cities or remote results from being considered. The unrestricted pass can also return local jobs. It cannot guarantee remote coverage.

Profesia uses one pass over distinct terms. Both adapters size each call by remaining eligible IDs, excluding known postings unless eligible for backfill. The collection budget can prevent another call. An error after an eligible result ends that search and marks it partial. Cross-source deduplication can reduce the final count. Glassdoor, StartupJobs and Cocuma also remove exact duplicate terms. Glassdoor removes exact duplicate cities. StartupJobs shares one total cap across all terms. LinkedIn and Glassdoor charge every downloaded row against the source limit, including duplicates.

### Jobstack listing fields

The five default terms map to three categories. Data engineer, BI developer and machine learning share one category. Data analyst and Python each use another. Unmapped terms are skipped. The first term labels the category, which is read once for up to two pages. The adapter removes repeated URLs before shared filtering.

For each posting link, the parser uses its closest article, list item or JobPosting wrapper only when it contains exactly one posting link. Otherwise it reads the link itself. The first title marker, h2 or h3 supplies the title, falling back to the first 12 words of link text. A single `hiringOrganization` supplies the employer, then the parser tries a matching logo or a unique legal name. It reads a single `addressLocality` from its content attribute or text, then tries the original employer and salary boundaries. A standalone hybrid label is cleared. This can leave the workplace unknown and therefore eligible.

Canonical identities recognize Jobs.cz posting IDs across Jobs.cz subdomains, and Titans uses a reference code where available. Other adapters use canonical URLs or source-specific IDs. Alternate URLs and source-specific IDs can identify the same vacancy differently; query-string stripping can also collapse different deep links. There is no semantic employer/title matching and no atomic cross-run reservation of an ID. Avoid overlapping runs if duplicate protection matters.

### Atmoskop and ITjobs screening

Atmoskop checks the title and known identity before spending a detail request when the listing has one distinct, non-truncated title on a native posting link. Missing or ambiguous titles still go through detail verification. ITjobs screens RSS titles and checks the posting ID, title, explicit workplace and three required sections. A fourth untitled application section is retained. For details declaring Windows-1250, valid UTF-8 takes precedence and invalid UTF-8 falls back to Windows-1250.

For these two adapters, optional `SOURCE_QUALITY.screening` counts candidates excluded before a detail, unrecognized or incomplete details, and offers rejected after parsing (`excludedBeforeDetail`, `invalidDetail`, `excludedAfterDetail`). `candidateLimit` records hitting a candidate bound. These counts precede the shared filters and are omitted when zero.

### Optional collection limits

`maxCollectionSeconds` and `maxCollectionRequests` accept positive safe integers. Both may be omitted. Invalid values stop the run before the Notion lookup or any source requests. The clock starts after the lookup and loading seen IDs, immediately before source collection.

Both workers share one counter. Each explicit source request during collection, including a failed attempt, feed, dictionary, native detail or explicit redirect hop, uses one slot. Each child Actor invocation uses one slot regardless of internal requests. Automatic transport redirects, SDK polling, child dataset reads, post-selection description enrichment and Notion operations are outside the budget. A source may need multiple reads before it can return a valid offer.

When a limit blocks new work, running requests can finish. Completed offers go through the usual filters and delivery. A slow response or final description fetch can extend elapsed time beyond the limit. The limit does not cancel child runs or cap charges. A warning records the first limit that prevented work. Spending the last available slot with no work left does not trigger a warning.

### Description enrichment and Notion

With Notion configured and active, the same enrichment step processes matching new offers from all selected sources. It keeps eligible source-provided text, attempts supported HTML details, and can follow one HTTP redirect to the first public destination, including a company careers page. For Jobs.cz only, a second HTTP redirect is allowed if the first destination is jobs.cz or www.jobs.cz, or if both destinations share the same origin. Each target must pass the same HTTPS, host and DNS checks. A unique title-matched JobPosting can supply missing company and city fields on the employer page. The card retains the original URL.

- LinkedIn selects the first nonblank string without HTML-like tags from `description_text`, `descriptionText` and `description`, in that order. The shared check then rejects truncation flags and trailing ellipses. It does not retry another field after that rejection. Jobs.cz uses `description_text` and can use the permitted detail resolver if needed. These checks cannot prove completeness.
- The parent skips direct detail requests for LinkedIn, Glassdoor, Indeed, Inwork, Tip-práce and HitPrace.
- HTML recognition checks title-matched JobPosting metadata, recognized templates, or unambiguous description elements whose page title/heading matches the offer. If two nested description markers produce exactly the same visible text, the shared extractor can use that text once when no existing extractor supplied a description. It does not join different bodies.
- A single structured description can be an introduction. To replace it, the page must have one matching heading and one unambiguous description. Two nested markers with identical text count as one. When there is no generic marker on a Jobs.cz detail, the same check can use the native job body. JSON-LD script types can include a charset parameter. The extracted text must start with the entire introduction followed by whitespace and more content. Hidden markers, inline hiding styles, conflicting headings and trailing ellipses prevent the replacement. This check uses static HTML and cannot establish completeness or evaluate external stylesheets.
- The detail resolver accepts HTTPS without embedded credentials or custom ports, validates public DNS answers, pins the selected IP while retaining TLS hostname verification, bounds HTML to 2 MB, and applies the redirect limits above. No scripts, credentials, cookies or browser rendering are supported by this resolver. These protections describe the detail resolver, not every listing adapter or external child Actor.
- JavaScript-only pages, blocked or expired listings, ambiguous metadata, inaccessible pages or disallowed redirects may have no description. The Notion page is still created with its metadata.
- The parent dataset omits `descriptionText`; independent Store Actor datasets may store their own output. No automatic purge of existing child or historical datasets is implied.

The Notion API version is pinned to 2022-06-28. Each attempt has a 30-second timeout and requests are spaced at least 350 ms apart. Database queries and block reads retry the same page up to twice on timeout, a dropped connection or HTTP 500, 502, 503 or 504. Invalid JSON and invalid pagination still stop the read. HTTP 429 retains the Retry-After or exponential delay, with at most five total attempts including any read retries. The database query follows pagination. Page creation failures are logged and later pages are attempted. Notion's `Source` property is written as a Select; the database must have a matching option for each source ID. If an append or readback for a long description is unconfirmed, the Actor reports the page for manual review and does not mark the offer as seen.

See [NOTION-PAGE.md](NOTION-PAGE.md) for the property mapping. Source uses the existing select option. A description that exceeds 100 child blocks including the link, or a request over 500,000 bytes, uses a separate append sequence. The writer reads all result pages and compares the text and links. Unverified writes are reported for review. Ordinary inline creates retain their single-request behavior.

### Logs and troubleshooting

| Signal                 | Interpretation                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOURCE_RESULT`        | Runner returned and relevant counts, or a failure reason. A runner may succeed with zero offers.                                                                                                                                                                                                                                                                               |
| `SOURCE_QUALITY`       | returned, valid, duplicates, kept, outsideCity, filteredOut, matched, written, status. Counts describe records returned by that runner, not every page or candidate internally discarded. `written` counts successfully created Notion pages, including metadata-only pages. Titans aliases are grouped. The work counters below explain how much work produced those records. |
| `RUN_COLLECTION`       | A budget interruption logs `status: incomplete`, `reason` (`request_limit` or `time_limit`) and the number of admitted `requests`. This is a collection warning independent of Notion delivery and platform run status.                                                                                                                                                        |
| `RUN_TIMING`           | Milliseconds spent reading existing Notion URLs (`notionLookupMs`), enriching descriptions across sources (`enrichmentMs`) and delivering new cards or backfills (`notionWriteMs`).                                                                                                                                                                                            |
| `NOTION_DESCRIPTION`   | Aggregate counts per enrichment pass, including redirects and refusals. An explicit employer detail can also contribute a refusal.                                                                                                                                                                                                                                             |
| `DESCRIPTION_COVERAGE` | Counts by source after final deduplication for new offers. These counts precede Notion delivery.                                                                                                                                                                                                                                                                               |
| `NOTION_SYNC`          | written, partial, failed, preview_only, skipped_missing_config or skipped_no_matches. A page may succeed without a description.                                                                                                                                                                                                                                                |

Both description logs retain `complete` (accepted by the extractor) and `missing` (all offers without accepted text). `missingReasons` breaks down the latter count, with one reason per affected offer.

- `truncated` indicates a recognized preview flag or trailing ellipsis.
- `too_large` indicates that the shared detail response exceeded 2,000,000 bytes. Long accepted text still uses the existing Notion batching rules.
- `fetch_failed` indicates an unavailable, refused or unusable detail response, including a failed transport or disallowed destination.
- `missing` means no accepted description and no more specific evidence.

A successful fallback clears the earlier preview reason. If the final detail request fails, its failure takes precedence. These counters cover offers returned for processing. They cannot diagnose records discarded inside an adapter or prove that every section was present. No text or diagnostic field is added to the parent dataset.

Per-source fields in `SOURCE_QUALITY`

- `limitedBy` records a collection limit for an interrupted adapter (`partial`) or a source that could not start (`skipped`).
- `status` distinguishes a completed adapter (`ok`), a reported partial result (`partial`) and a failed adapter (`failed`). Jobstack reports partial coverage when a page fails after another page succeeds. Lever and Greenhouse report partial coverage when individual board requests fail but some succeed. The first detected failure supplies a bounded `reason`, such as `http_503`, `timeout`, `missing_configuration` or `unexpected_format`. An empty result alone does not establish that the source had no vacancies.

- `collectionMs` measures the adapter and shared relevance checks, including failed attempts. Source durations can overlap and should not be added to estimate elapsed run time. Shared enrichment is timed once because its requests can overlap.
- `listingRequests` and `detailRequests` count explicit source transport attempts, including failed requests and explicit redirect hops. Listing counts include feeds and dictionaries. A request blocked before transport does not count. SDK calls, automatic transport redirects and work inside child Actors are outside these counters.
- For instrumented child calls (Jobs.cz, Profesia, StartupJobs and Glassdoor), `child.calls` counts attempted [Actor.call](https://docs.apify.com/sdk/js/reference/class/Actor) invocations. `child.priced` counts responses reporting a valid [usageTotalUsd](https://docs.apify.com/api/client/js/reference/interface/Run). `child.reportedUsd` sums those values only and is null when none are available. An absent child object supplies no cost information. Partial sums exclude unknown costs and parent charges.
- `child.failed` counts returned runs with status `FAILED`, `TIMED-OUT` or `ABORTED` and is omitted when zero. If all instrumented child runs fail and return no offers, the source reports `failed` with reason `child_failed`. Mixed runs or recovered offers indicate `partial`. A successful empty search can still report `ok`. This check cannot detect errors logged only inside a child that reports success.
- `notionMs` includes rate-limit waits, failed requests and verification during delivery for this source. `writtenWithText` and `writtenWithoutText` split successful new cards. Existing-page backfills remain separate. A text-bearing card does not prove that the source supplied every section.

If there are no matches, inspect source return counts, city rules, enabled keyword groups and the cap. For missing descriptions, distinguish a missing source field from a failed detail extraction, a blocked or expired URL, a blocked redirect, a JavaScript-only page and a Notion payload rejection. Compare the original posting with the page body for a representative authorized sample.

### Code map and testing

- `src/main.ts`: dispatch, pipeline, manual Indeed import, GetJob and diagnostics.
- `src/sources.ts`: four Store Actor adapters and enrichment.
- `src/sources/`: source-specific parsers and fetch helpers.
- `src/types.ts`, `src/offer-fields.ts`: normalized types and fields.
- `src/canonical.ts`, `src/dedup.ts`, `src/filters.ts`: identity and filtering.
- `src/description.ts`, `src/page-description.ts`, `src/page-redirect.ts`: description eligibility, HTML recognition and redirect handling.
- `src/notion.ts`: existing URLs, creation and description delivery.
- `.actor/actor.json`, `.actor/input_schema.json`, `Dockerfile`, `package.json`, `tsconfig.json`: project configuration.
- `test/`: Vitest fixtures and simulated service checks. See [PROGRESS.md](PROGRESS.md) for scoped results and limitations.

Use `npm ci`, `npm run build` and `npm test` for local verification. Both [Docker stages](https://docs.apify.com/actors/development/actor-definition/dockerfile) use the same lockfile. The runtime install omits development and optional dependencies. The Node 24 image tag is mutable, so the complete image is not pinned.

### Dependency audit

Run `npm audit --omit=dev` and `npm audit` separately. The initial locked tree produced the same 21 affected package names in both reports (19 high, 2 moderate). They include parents of vulnerable dependencies. The 15 distinct advisories below concern five transitive packages. A package path alone does not establish exploitability.

| Dependency  | Use and affected range in this tree                                                                                                                        | Advisories                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parse5`    | 7.3.0 via Cheerio, used for parsing external HTML. Cheerio requires 7.x and the fix starts at 8.1.1.                                                       | [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84)                                                                                                                                                                                                                                                                                                                                                                                   |
| `domutils`  | 3.2.2 via Cheerio and htmlparser2, used for tree operations. Parents require 3.x and the reports cover versions through 4.0.2.                             | [GHSA-42h4-gpjh-8xhf](https://github.com/advisories/GHSA-42h4-gpjh-8xhf), [GHSA-qx47-vpjg-465w](https://github.com/advisories/GHSA-qx47-vpjg-465w), [GHSA-f3vc-4w2g-4762](https://github.com/advisories/GHSA-f3vc-4w2g-4762), [GHSA-5pwf-qwq7-cwxj](https://github.com/advisories/GHSA-5pwf-qwq7-cwxj), [GHSA-pvqx-4ghw-x6gp](https://github.com/advisories/GHSA-pvqx-4ghw-x6gp), [GHSA-67qx-9g9r-35qr](https://github.com/advisories/GHSA-67qx-9g9r-35qr) |
| `css-what`  | 6.2.2 via cheerio-select and css-select. The Actor uses fixed selectors. Parents require 6.x and the fixes start at 8.1.0.                                 | [GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4), [GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942), [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff)                                                                                                                                                                                                                               |
| `minimatch` | 9.0.9 via Crawlee core, which requires 9.x. The Actor does not supply user glob patterns. Both reported ranges extend into 11.x.                           | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4)                                                                                                                                                                                                                                                                                                         |
| `basic-ftp` | 5.3.1 via apify-client, proxy-agent, pac-proxy-agent and get-uri. No direct FTP use in the Actor. The parent requires 5.x and the reports extend into 6.x. | [GHSA-c475-qrg2-pj4r](https://github.com/advisories/GHSA-c475-qrg2-pj4r), [GHSA-5pm8-86m8-9m6r](https://github.com/advisories/GHSA-5pm8-86m8-9m6r), [GHSA-r4jh-29pc-gfqr](https://github.com/advisories/GHSA-r4jh-29pc-gfqr)                                                                                                                                                                                                                               |

Affected direct dependencies are `cheerio`, `@crawlee/cheerio` and `apify`. The source imports Cheerio and Apify directly. Crawlee core is also present through the SDK. No additional finding appeared in the development-only portion. npm proposed an Apify major upgrade for the proxy chain and no compatible fix for the other paths. The initial lockfile had no overrides. Audit results can change as new advisories are published.

The current lockfile pins patched transitive versions through npm overrides. Cheerio and Apify keep their original direct versions. The local package in `compat/domutils` re-exports the registry implementation of `domutils` 4.1.2 and restores the `isTag` export from `domhandler` for the existing selector engines. Both Docker stages copy this package before installation. Check `npm ls domutils` to verify the resolved registry version. Remove the compatibility package and related overrides once the upstream ranges allow the patched releases and the parser suite passes without them.

Run a bounded and authorized end-to-end smoke test before scheduling: inspect dataset metadata, source-quality logs, actual Notion pages and the original source descriptions. Scheduling is an Apify configuration step, not a feature activated by this repository.

---

## Historical engineering record

The following records describe what was observed and changed at the time. Historical implementation parameters, live-test counts and statuses are not current guarantees. See the current sections above for today’s configuration.

### Engineering log · 19–20 December 2026 (Europe/Prague)

### What broke, why, and what was checked

| Area                               | Cause / finding                                                                                                                                                   | Fix or current status                                                                                                                                                                                                                                                                  |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cocuma city coverage               | A separate site-side city filter could drop listings before the shared filter saw them.                                                                           | The agreed design is one shared city filter, including recognised Prague districts. Review the saved configuration and a representative live run before claiming full coverage.                                                                                                        |
| Source diagnostics                 | A successful Actor run did not show whether an individual source was empty, filtered, duplicated or failed.                                                       | Per-source counters separate returned, valid, duplicate, filtered, matched and written offers. The 06:04 run showed that one write can succeed even when no description is prepared.                                                                                                   |
| Description leakage                | The main dataset originally received the whole description. The Jobs.cz helper could also store full details in its own output.                                   | The main dataset strips descriptionText; the Jobs.cz helper had detail collection off at that checkpoint and now requests details. Full text goes to the Notion card body, not the main output; existing helper data was not purged.                                                   |
| Missing Jobs.cz descriptions       | The first detail request could return a trailing-slash redirect. The later Jobs.cz-only resolver still rejected employer subdomains and did not follow redirects. | Build 0.1.89 normalised the slash but did not solve employer pages. In the 05:31 test (30 each from Jobs.cz and StartupJobs), five Job cards were written, all from Jobs.cz, and zero descriptions were automatic. Three were briefly added manually; those were not an Actor success. |
| StartupJobs and HitPráce           | Listing collection and full-text extraction are separate. The old code only extracted details for Jobs.cz.                                                        | Both sources can supply listings; the earlier version wrote metadata only for these sources. The shared detail resolver now attempts the public detail for every new, matched offer, regardless of source.                                                                             |
| Notion layout                      | The table and the layout inside each offer card were confused during a change.                                                                                    | Table layout restored. Name → Open shows the card body; the table properties remain available. No change to the Actor's Notion mapping is part of this fix.                                                                                                                            |
| Test settings and cleanup          | Save & start saved the test input and triggered an extra run while restoring defaults.                                                                            | The extra run wrote no Notion cards. The 22 test-day cards were moved to Notion Trash and the three corresponding main Apify datasets were removed after confirmation; run history and helper datasets were not intentionally changed.                                                 |
| GitHub sync and additional sources | Live description coverage was not proven. LinkedIn/Indeed/Glassdoor are not interchangeable with an approved data feed.                                           | At that point in the investigation, no GitHub push or publication. Keep unresolved sources out of live tests unless their input is verified.                                                                                                                                           |

### Shared description resolver

The resolver runs after deduplication and filtering, immediately before the Notion write. It tries the original public HTTPS detail and normally follows one HTTP redirect, with the Jobs.cz exception described above. It accepts a uniquely matched JobPosting description or a specific recognised description element. The existing direct Jobs.cz layout remains supported. The original source URL is preserved. The resolver does not execute page scripts, send credentials or cookies, follow links on the destination page, or bypass a blocked response. DNS answers must be public and the connection uses a validated IP address while still verifying the HTTPS hostname.

**Build 0.1.90:** TypeScript rejected the extra autoSelectFamily option. The correction removes that option but keeps the explicit IP family, validated address and pinned lookup.

**Verified locally:** 12 deterministic cases passed, including arbitrary employer domains, a normal first redirect, a second redirect being rejected, private and mixed DNS, a prohibited literal IP, a URL with credentials, HTTP 403, a JavaScript-only shell, a wrong or ambiguous posting title, and the original Jobs.cz layout. An earlier isolated Notion check independently proved that a supplied 3,177-character description is preserved in the payload. The mock verification is not a live Notion write or a measurement of coverage.

**Build 0.1.91 passed** in Apify (build only; no live collection or Notion write). Full-text coverage is not yet verified by source. If the first public HTTPS destination supplies no verifiable description (including JavaScript-only pages like the previously inspected NN and CEZ examples, blocked or expired listings, or a second redirect), the offer keeps metadata only. Next: read back a bounded, separately approved Notion pilot and measure coverage by source.

**HTML template follow-up:** Cocuma and Jobstack returned HTTP 200 and contained the description in ordinary HTML, but neither sample exposed matched JobPosting metadata. The new fallback selects Cocuma job-detail sections and Jobstack description, requirements and benefits separately, with a matching title and a verified detail URL. Local replay of the captured pages recovered 4,487 and 1,361 characters respectively; unrelated titles, injected contact links and navigation were rejected. NN and CEZ still need browser rendering on the first destination because their raw HTML has an empty vacancy container. No live collection or Notion sync was run for this change.

### Additional historical checkpoints

- 19 December, build 0.1.80: Cocuma moved to the global city filter; the then-current dispatch supported `cocumaMaxPages` and ignored `cocumaCities`. Eleven mocked cases passed in a separate sandbox, not committed as tests. No live run at that checkpoint. The current runner uses a fixed one-page limit.
- 19 November: junior.guru and DataTalk ran live, with six and nine database rows respectively. Some junior.guru listings point to aggregating/external platforms.
- Early source runs: Jobs.cz company/location/salary could be incomplete; some ads occurred on more than one source. Profesia returned few titles for certain queries. These observations motivated canonical IDs and later field normalization.
- 4 December: Jobsik parser pagination was extended as a pending change; StartupJobs and CoolJobs were added to the source selection and custom-runner work.
- 4 December, builds 0.1.48–0.1.50: title include matching became compulsory; AI/ML developer, agentic and additional engineering phrases were added. Bare "developer", "data" and "AI" were deliberately avoided as broad filters.
- Build 0.1.60: Notion rate-limit retry, updating seen IDs only on successful writes and improved canonical identity.
- Build 0.1.92, 20 December: description template follow-up; TypeScript and 11 targeted tests passed. Full suite reported 28 passed / 8 failed; no live collection or Notion write was run.

### titans.cz and join.titans.eu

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

### Token input removed and build 0.1.43 (4 Dec 2026)

- The `notionToken` input field was removed (revision 3fd12abc23f7c56f). `NOTION_TOKEN` is now read only from the secret environment variable. The `Input` type, `src/main.ts`, and the input schema no longer mention a token input.
- Build 0.1.42 FAILED: TypeScript reported 20 errors in `cocuma.ts`, `datatalk.ts`, `junior-guru.ts` and `titans.ts`, all `Cannot find module 'cheerio'`. `cheerio` had only come in as a transitive dependency of `@crawlee/cheerio`, which the build did not install.
- Fix (revision d62916753a76abb8): `"cheerio": "^1.0.0"` added as a direct dependency in `package.json`.
- Build 0.1.43 SUCCEEDED (4 Dec 2026): TypeScript errors cleared.

### Keyword filter required for every source (builds 0.1.48 and 0.1.49, 4 Dec 2026)

- `src/filters.ts` (revision 086d908f50d4e79f): an empty keyword list no longer keeps every offer. Every source needs at least one enabled keyword group or custom keyword to match the title, and this applies to jobsik.cz, cocuma.cz, startupjobs.cz and cooljobs.eu as well as the others. The Data and BI group is on by default.

### Sources added (17 Nov 2026, status updated 20 Nov 2026)

- **junior.guru** (`src/sources/junior-guru.ts`): parses `https://junior.guru/jobs/`. Each card is `li.jobs-item`; the title link is `a.jobs-title-link`, the company is the first `strong.jobs-info-item`, and the location is the `.jobs-info-item` with a geo icon. The page aggregates Jobs.cz postings, so it overlaps with the Jobs.cz Store Actor.
- **datatalk.cz** (`src/sources/datatalk.ts`): parses `https://www.datatalk.cz/datajobs/`. The page is server-rendered; companies are `article.h-feed` and jobs are `li.h-entry`. One fetch serves every query, filtered by title, company, and location.

### Testing

Parsers were checked against saved HTML (`datatalk.html`, `junior.html`): datatalk gives 42 offers, junior.guru gives 268, with no duplicate ids within either page.

## Shared description reliability (locally tested, not deployed)

- Preserve source-native text from Lever, Greenhouse, MPSV's `upresnujiciInformace.cs`, and a title-validated detail already returned by Titans, Asociace.ai or Cooljobs. MPSV's official field is the published additional-information text, not proof the employer's full external vacancy description is present.
- For a source with no native complete text, retain the existing DNS-pinned bounded HTTPS detail fetch. Apply the HTTP redirect limits above **or** one unique explicit external vacancy-detail link on a title-matched page. Require the destination text to match the job title. Never follow second hops, login, application pages, generic career boards, ambiguous links or denied hosts. HTML without matching structure stays missing. The link recognition is intentionally conservative; source-specific fixtures are still needed.
- URL canonicalization retains meaningful query parameters and fragments. Prefer a complete description for a proven same vacancy and deduplicate matching verified destination URLs. Identical title/company/location alone cannot prove identity; candidates without a shared verified URL or stable ID remain separate. Existing alias-led dedup is limited to URLs in the current Notion database or recorded seen IDs; old cross-portal cards without shared identifiers need review.
- `descriptionBackfill: true` opts into repairing an exact unique existing empty page; rows retain their present properties and application status. A page with manual text or legacy generated-only blocks is classified for review, not overwritten. Readback tests compare all text and original URL in the appended block. No live Notion permissions or concurrency behavior is established by mock tests.
- Missing descriptions create the original minimal card but are not marked as complete; `DESCRIPTION_COVERAGE` logs counts for selected fresh offers. The source quality report still measures matching and creation rather than completeness. Existing helper Store Actors may independently persist their own datasets; this patch only ensures the main Actor does not persist description text.
- Restrictions remain explicit. An unavailable source or a page without usable data is not a successful full-description scrape. No blanket all-source production claim is made.
