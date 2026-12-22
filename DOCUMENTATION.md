# all-czech-it-jobs-to-notion: technical documentation

This document separates the current repository implementation from historical engineering evidence. The source review is based on GitHub revision `7f61f44` (22 December 2026). It does not establish a deployed Apify build, live source availability, or end-to-end coverage. Build 0.1.92 is an earlier checkpoint.

## Architecture and configuration

All normal source runners produce `JobOffer` objects: `id`, `source`, `title`, `company`, `location`, `salary`, `url`, `query`, `scrapedAt` and optional `descriptionText`. Absent metadata remains empty. The orchestrator dispatches configured runners independently and performs shared validation, deduplication, filtering and optional Notion synchronization.

The schema supplies 26 default source IDs and a cap of 5 per source (1–500). Saved `join.titans.eu` selections resolve to `titans.cz` once. Missing fields inherit schema defaults including Praha, Data and BI, custom keywords and exclusions. Explicit empty lists and false flags survive. Search Queries drive adapters supporting upstream search. Final title keywords remain independent. Package `.actor/input_schema.json` alongside the dist directory for standalone builds.

The Notion token is read from the secret `NOTION_TOKEN`. Database ID resolution uses `notion_database_id`, then `notionDatabaseId`. `JOOBLE_API_KEY` supplies the Jooble API credential. The standard Apify SDK credential is `APIFY_TOKEN`; the runtime copies the legacy environment variable `Apify` to it only if the standard variable is absent. Never place tokens in input JSON, docs or source code.

### Source dispatch

| Source                         | Current implementation                                                                                                                                                                                    |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jobs.cz                        | Child Actor, one query at a time; detail collection off. Listing metadata is normalized.                                                                                                                  |
| Profesia.cz                    | Child Actor, one query at a time, remaining source budget.                                                                                                                                                |
| StartupJobs.cz                 | Child Actor, all queries in one run, details/company enrichment off. Combined returned offers are capped by the parent pipeline.                                                                          |
| LinkedIn                       | Child Actor, sequential query/location pairs with remaining budget; Czech Republic fallback when no cities given. The implementation changed on 22 December; latest live verification is not established. |
| GetJob.cz                      | Direct IT listing response; native offers only, query matching in title/tags and shared city/relevance checks, up to five listing pages. An HTTP refusal or unexpected response is a source failure.      |
| Cocuma                         | Custom parser, one listing page per query in the current dispatch; shared city filter. No separate current `cocumaCities` or `cocumaMaxPages` input.                                                      |
| Titans and join.titans.eu      | Shared custom runner; two listing families, up to eight listing pages per family, one accepted-offer budget. Both use the `titans.cz` source label. Selecting either can read both.                       |
| Jooble                         | Official API adapter; up to five distinct search terms and one request page per term.                                                                                                                     |
| MPSV                           | Open-data adapter using recent vacancy data and municipality mapping.                                                                                                                                     |
| Lever                          | Official public employer Postings API, one source budget across configurable boards; global and EU instances supported.                                                                                   |
| Greenhouse                     | Official public employer Job Board API with full post content; one source budget across configurable boards.                                                                                              |
| ITjobs.cz                      | Operator-published RSS discovery with complete native detail.                                                                                                                                             |
| Manpower IT                    | Observed public listing and detail paths, preserving query-based vacancy IDs.                                                                                                                             |
| Other standard custom adapters | junior.guru, DataTalk, Jobsik, CoolJobs, Jobstack, Prace-brigady, Jenfirmy, Prace.katalog, Asociace AI, Jenprace, Dobraprace and Hitprace.                                                                |

The full tracked catalogue is [sources-list.md](sources-list.md). Inwork and Tip-prace are legacy code excluded from default selection; they require an appropriate access path and should not be treated as verified live integrations. Glassdoor and Contractors.cz remain candidates. Inclusion in the catalogue does not establish permission to collect data.

A nonempty authorized Indeed export activates a distinct manual import path (no Indeed or other source crawler). It requires Czech country code, title and an eligible Indeed job URL; optional company, location and salary are mapped. It previews filtered results in the parent dataset unless `indeedExportWriteToNotion` is explicitly enabled. No public job-feed API is claimed.

### Lever API source

The [official Lever Postings API](https://github.com/lever/postings-api) explicitly permits third-party collection of published postings; nonpublic jobs are not exposed. The read-only adapter uses the fixed global or EU API host, a validated employer slug and bounded JSON pagination (50 rows, at most five pages per board, maximum 20 boards). The default list contains Oddin.gg, Quantlane, Ataccama, Keboola and Integrators services. Every public job from those feeds is eligible for the existing shared city and keyword filters: no Prague-only upstream query, country hardcode or parallel city system. Multiple locations are retained, and remote-only offers with no fixed location use Remote. An empty shared city selection keeps the existing unrestricted location behavior.

Lever's combined description does not include its structured requirement and benefit lists or optional closing content. The adapter joins these parts into one plain-text body with line breaks and bullet points, and supports list-only postings. Malformed or incomplete descriptions are rejected, and URLs must match the configured Lever instance, board and posting UUID. Notion receives the full body and original URL via the shared writer; only metadata reaches the parent Apify dataset. A failed board stops without switching host or circumventing the response; a warning identifies that board, while healthy boards can still yield results. If every board fails, the source reports failure. The default source registration is added to the repository, not a deployed Actor or saved live input.

### Greenhouse Job Board API source

The [official API](https://docs.greenhouse.io/job-board.html) describes public published vacancies, with no authentication needed for GET listing requests; it expressly documents `content=true` as returning full job descriptions and associated offices. This technical access is not a blanket content-reuse licence. Only the fixed public API host and validated board tokens are used. The five initially configured boards are Similarweb, Everpure (token purestorage), Second Foundation (one canonical token, not the overlapping sfweb), Bloomreach and Capco. Responses are limited to 20 MB and 2,000 rows per board, must match the published total, and are not followed through redirects. A failed board is reported and skipped, without fallback against an access refusal. A complete failure stops the source; a healthy partial result remains available.

Each source posting retains the explicit location and additional office locations provided in that specific job post's metadata, rather than a company-wide office directory. An expressly exclusive primary location takes precedence. The shared location filter can match any explicitly listed city, not just Prague; no upstream geographic hardcode is used. Ambiguous country-only labels remain as supplied and are not converted into guessed cities. The content field supplies the entire post including any configured board introduction/conclusion; HTML entities are decoded and headings/list items are retained in a plain-text representation. Only recognized native Greenhouse job URLs matching board and ID are accepted, including the observed EU job host for Second Foundation. Prospect posts, malformed or explicitly truncated content are excluded. Application or candidate APIs are never called. One source cap spans all boards; shared title filters, dedup and Notion writer are unchanged. Metadata alone enters the parent dataset.

### ITjobs RSS and Manpower IT sources

ITjobs publishes an explicit public RSS endpoint, linked from its job-listing footer. It returns stable numeric GUIDs and detail URLs, but does not contain all sections of the advertisement. The adapter verifies the RSS channel title, requires GUID/path agreement, then opens the native HTTPS detail. A numeric detail redirect is accepted only once, on the same origin and with the same numeric posting ID. The native HTML must have the exact expected heading, reference number, three complete job-text sections (Popis, Požadavky, Nabídka), and consistent location. An incomplete layout is not promoted to a full-text job; recruiter metadata and forms are ignored. The agency is recorded as such, rather than inventing the undisclosed client.

Manpower IT supplies native listings under /hledam-praci/ and full details under /hledam-praci/detail-pozice/?id_position=ID. The adapter reads only exact matching native detail links and numeric pagination links actually present in the listing. It validates the detail title and application link pointing to the same ID, extracts the dedicated description container and explicit job location, and will not open the application link, favorite action, account route or third-party link. The stable identity includes id_position; distinct jobs must not collapse to the same query-free URL. Contact cards are not copied. The agency is identified rather than guessing an unnamed end employer.

Both sources use the existing shared city and relevance filters and have no Prague-specific input. Each scan is limited to 60 unique detail candidates and one common accepted-offer cap. Manpower listing requests are limited to five pages. Public transport is unauthenticated, with 10-second and 2-MB response limits and no retries or proxy fallback. Non-200 or unexpected redirect/response stops the source. Full source text is passed to the existing Notion writer, while the parent dataset contains metadata only. Tests verify the actual mocked Actor entry point, including two distinct query IDs, Brno filtering, entire body and original URL in Notion, with no external API calls. The browser-observed layout is current evidence, but standalone cloud terminal HTTP timed out; no live Actor run or deployment is claimed. Availability and reuse scope should be verified before an authorized run.

### Candidate source (not default)

Atmoskop native links can be collected from the public job overview and bounded pagination. The proposed adapter accepts the observed native detail markup or an unambiguous JobPosting record and requires eligible description, title, employer and location, then uses shared filters and the existing Notion writer. No external careers or Jobs.cz links are imported in this candidate; no internal GraphQL, proxy or login is used. Synthetic tests validate the pipeline; the browser DOM contract was observed, but direct Actor-style HTTP transport has not been validated, so do not activate by default. Miton is not implemented: its career page is a talent scout and the curated AI links lead to a third-party service whose fallback robots policy disallows scraping.

Contractors publishes a six-card page with explicit next-page links. The candidate recognizes the source-specific active status, title, location, and the full detail article, omitting the application form. The anonymous end client is not guessed: the company field identifies Contractors as recruitment agency. Shared filters and deduplication apply; maximum five listing pages and 40 detail requests. Only observed public listing and detail paths are allowed, and redirects, refusals and unrecognized listing pages stop the source. It is not in the default or Console input schema. No live hosted run or permission to reuse content has been established.

### Shared pipeline

1. Validate input and source selections, load seen IDs and existing Notion URLs when configured. An invalid selection, unreadable/mismatched database schema or incomplete database index stops the run before collection. Readable schema is not proof of write permission. The required `Source` property supports `select` or `rich_text`; preflight detects its type and the writer uses the corresponding payload. Other required property types remain strict. Verified redirected URLs and their original page IDs are stored as metadata in the destination-specific named store, not in run-local storage alone. During preflight the alias is accepted only when the original URL still identifies exactly the same Notion page.
2. Run selected sources within their discovery bounds. Reject invalid offer records and apply shared city, title and identity filters before the retained-offer cap. Location names use whole-word matching and normalized aliases; unknown and remote-only locations may pass, but home office does not override a known nonmatching city.
3. Deduplicate relevant records within each source and interleave available search groups before retaining at most the configured source limit. A discovery/request limit may still yield fewer relevant records. Then deduplicate across sources. The global `maxItemsPerRun` cap (500 by default, configurable 1–1,000) applies after identity and relevance filtering to new and retry candidates together. Sources take turns; recovery and fresh candidates alternate within a source when the cap binds. This bounds enrichment and candidate writes, not upstream discovery requests. Opt-in backfill candidates remain limited to uniquely identified existing cards.
4. With Notion configured and writing enabled, attempt description enrichment and recheck identity. Save ready metadata to the parent dataset; `descriptionText` is explicitly omitted.
5. Store retry metadata before creating or recovering a page. Write genuine complete or partial text, defer missing text, and verify all written blocks before persisting a completed seen ID (up to 20,000 IDs, not in preview mode). Pending offers are retried independently of rediscovery.

Canonical identities recognize Jobs.cz posting IDs across Jobs.cz subdomains, and Titans uses a reference code where available. Other adapters use canonical URLs or source-specific IDs. Alternate URLs and source-specific IDs can identify the same vacancy differently; query-string stripping can also collapse different deep links. There is no semantic employer/title matching and no atomic cross-run reservation of an ID. The operator keeps runs targeting the same database non-overlapping; no new locking mechanism is introduced.

### Description enrichment and Notion

With Notion configured and active, the same enrichment step processes matching new offers from all selected sources. It keeps eligible source-provided text, attempts supported HTML details, and can follow one HTTP redirect to the first public destination, including a company careers page.

- Source-provided text is evaluated using visible content and truncation markers/ellipsis checks. Length alone is not proof of completeness.
- HTML recognition checks title-matched JobPosting metadata, recognized templates, or unambiguous description elements whose page title/heading matches the offer.
- The detail resolver accepts HTTPS without embedded credentials or custom ports, validates public DNS answers, pins the selected IP while retaining TLS hostname verification, bounds HTML to 2 MB, and allows one HTTP redirect. No scripts, credentials, cookies or browser rendering are supported by this resolver. These protections describe the detail resolver, not every listing adapter or external child Actor.
- JavaScript-only pages, blocked or expired listings, ambiguous metadata, inaccessible pages or second redirects may have no description. A genuine excerpt is marked partial; an offer without text is deferred without creating a page.
- The parent dataset omits `descriptionText`; independent Store Actor datasets may store their own output. No automatic purge of existing child or historical datasets is implied.

The Notion API version is pinned to 2022-06-28. Requests have a minimum spacing of roughly 350 ms and a 20-second request deadline. Explicit HTTP 429 rejections may be retried up to five total attempts, honoring Retry-After within 30 seconds; longer delays stop the request. Safe reads (GET and database query) also retry transient network failures and HTTP 408/500/502/503/504. Ambiguous writes are not blindly retried. Database and block queries reject malformed or repeated cursors. Page creation failures are logged and later pages are attempted.

See [NOTION-PAGE.md](NOTION-PAGE.md) for the actual property mapping. A usable description becomes a collapsed page-body toggle containing text and the original URL only. It is labelled incomplete if only partial text is available. Long bodies are split into bounded batches and verified through paginated block readback. The named database-specific pending store retains only metadata and generated-block fingerprints, retries eligible entries oldest-attempt-first, and removes entries after verified completion. Legacy empty cards can be repaired on rediscovery using the existing opt-in.

### Logs and troubleshooting

| Signal               | Interpretation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOURCE_RESULT`      | Runner returned and kept counts, or reported failure (including available HTTP status). A runner may succeed with zero offers.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `SOURCE_QUALITY`     | returned, valid, duplicates, kept, outsideCity, filteredOut, matched, written, status. Instrumented discovery adapters also report discovery status, request count and dataset reads where applicable; legacy adapters report unknown discovery coverage. Counts describe returned records, not every candidate discarded upstream. Additional fields distinguish processed, deferredByRunLimit, completeVerified, partialVerified, missing, writeUnverified and backfilled; diagnostics contain safe error categories rather than raw provider payloads. |
| `NOTION_DESCRIPTION` | Aggregate complete, partial, missing, redirects, secondRedirect and refused counts. "Complete" means accepted by the extractor; it does not prove that the entire original page was reproduced.                                                                                                                                                                                                                                                                                                                                                           |
| `RUN_BUDGET`         | Global limit, eligible candidates, processed and deferred counts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `NOTION_SYNC`        | written, partial, failed, preview_only, skipped_missing_config or skipped_no_matches. Created pages, verified complete descriptions, deferred missing descriptions and failures are distinguished.                                                                                                                                                                                                                                                                                                                                                        |

If there are no matches, inspect source return counts, city rules, enabled keyword groups and the cap. For missing descriptions, distinguish a missing source field from a failed detail extraction, a blocked or expired URL, a second redirect, a JavaScript-only page and a Notion payload rejection. Compare the original posting with the page body for a representative authorized sample.

### Code map and testing

- `src/main.ts`: dispatch, pipeline, manual Indeed import, GetJob and diagnostics.
- `src/sources.ts`: four Store Actor adapters and enrichment.
- `src/sources/`: source-specific parsers and fetch helpers.
- `src/types.ts`, `src/offer-fields.ts`: normalized types and fields.
- `src/canonical.ts`, `src/dedup.ts`, `src/filters.ts`: identity and filtering.
- `src/description.ts`, `src/page-description.ts`, `src/page-redirect.ts`: description eligibility, HTML recognition and redirect handling.
- `src/notion.ts`: existing URLs, creation and description shortcut.
- `.actor/actor.json`, `.actor/input_schema.json`, `Dockerfile`, `package.json`, `tsconfig.json`: project configuration.
- `test/`: 11 files with 48 declared test cases at the reviewed revision. No separate `test/main.test.ts` or dataset/output schema files are present.

`npm ci`, `npm run build` and `npm test` install the locked dependency tree, compile and execute the test suite without running a live collection. CI runs the build, offline Actor smoke and test suite; lint, formatting and dependency audits run as separate checks. The repository has a lockfile and flat ESLint configuration. Local tooling contracts also exercise the real SDK's filesystem storage with an isolated synthetic input and named metadata store. The package metadata declares ISC; no standalone license file has been added. See [PROGRESS.md](PROGRESS.md) for scoped results and remaining issues.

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
| Description leakage                | The main dataset originally received the whole description. The Jobs.cz helper could also store full details in its own output.                                   | The main dataset strips descriptionText; the Jobs.cz helper runs with detail collection off. Full text goes to the Notion card body, not the main output; existing helper data was not purged.                                                                                         |
| Missing Jobs.cz descriptions       | The first detail request could return a trailing-slash redirect. The later Jobs.cz-only resolver still rejected employer subdomains and did not follow redirects. | Build 0.1.89 normalised the slash but did not solve employer pages. In the 05:31 test (30 each from Jobs.cz and StartupJobs), five Job cards were written, all from Jobs.cz, and zero descriptions were automatic. Three were briefly added manually; those were not an Actor success. |
| StartupJobs and HitPráce           | Listing collection and full-text extraction are separate. The old code only extracted details for Jobs.cz.                                                        | Both sources can supply listings; the earlier version wrote metadata only for these sources. The shared detail resolver now attempts the public detail for every new, matched offer, regardless of source.                                                                             |
| Notion layout                      | The table and the layout inside each offer card were confused during a change.                                                                                    | Table layout restored. Name → Open shows the card body; the table properties remain available. No change to the Actor's Notion mapping is part of this fix.                                                                                                                            |
| Test settings and cleanup          | Save & start saved the test input and triggered an extra run while restoring defaults.                                                                            | The extra run wrote no Notion cards. The 22 test-day cards were moved to Notion Trash and the three corresponding main Apify datasets were removed after confirmation; run history and helper datasets were not intentionally changed.                                                 |
| GitHub sync and additional sources | Live description coverage was not proven. LinkedIn/Indeed/Glassdoor are not interchangeable with an approved data feed.                                           | At that point in the investigation, no GitHub push or publication. Keep unresolved sources out of live tests unless their input is verified.                                                                                                                                           |

### Shared description resolver

The resolver runs after deduplication and filtering, immediately before the Notion write. It tries the original public HTTPS detail and follows at most one HTTP redirect, to the first destination only. It accepts a uniquely matched JobPosting description or a specific recognised description element. The existing direct Jobs.cz layout remains supported. The original source URL is preserved. The resolver does not execute page scripts, send credentials or cookies, follow links on the destination page, or bypass a blocked response. DNS answers must be public and the connection uses a validated IP address while still verifying the HTTPS hostname.

**Build 0.1.90:** TypeScript rejected the extra autoSelectFamily option. The correction removes that option but keeps the explicit IP family, validated address and pinned lookup.

**Verified locally:** 12 deterministic cases passed, including arbitrary employer domains, a normal first redirect, a second redirect being rejected, private and mixed DNS, a prohibited literal IP, a URL with credentials, HTTP 403, a JavaScript-only shell, a wrong or ambiguous posting title, and the original Jobs.cz layout. An earlier isolated Notion check independently proved that a supplied 3,177-character description is preserved in the payload. The mock verification is not a live Notion write or a measurement of coverage.

**Build 0.1.91 passed** in Apify (build only; no live collection or Notion write). Full-text coverage is not yet verified by source. If the first public HTTPS destination supplies no verifiable description (including JavaScript-only pages like the previously inspected NN and CEZ examples, blocked or expired listings, or a second redirect), the offer has no verified full text. Current recovery behavior is described above. Next: read back a bounded, separately approved Notion pilot and measure coverage by source.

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
- For a source with no native complete text, retain the existing DNS-pinned bounded HTTPS detail fetch. Read at most one HTTP redirect **or** one unique explicit external vacancy-detail link on a title-matched page. Require the destination text to match the job title. Never follow second hops, login, application pages, generic career boards, ambiguous links or denied hosts. HTML without matching structure stays missing. The link recognition is intentionally conservative; source-specific fixtures are still needed.
- URL canonicalization retains meaningful query parameters and fragments. Prefer a complete description for a proven same vacancy and deduplicate matching verified destination URLs. Identical title/company/location alone cannot prove identity; candidates without a shared verified URL or stable ID remain separate. Existing alias-led dedup is limited to URLs in the current Notion database or recorded seen IDs; old cross-portal cards without shared identifiers need review.
- `descriptionBackfill: true` opts into repairing an exact unique existing empty page; rows retain their present properties and application status. A page with manual text or legacy generated-only blocks is classified for review, not overwritten. Readback tests compare all text and original URL in the appended block. No live Notion permissions or concurrency behavior is established by mock tests.
- Missing descriptions are deferred; `DESCRIPTION_COVERAGE` distinguishes complete, partial and missing candidates, including retries. The source quality report still measures matching and creation rather than completeness. Existing helper Store Actors may independently persist their own datasets; this patch only ensures the main Actor does not persist description text.
- Restrictions remain explicit. An unavailable source or a page without usable data is not a successful full-description scrape. No blanket all-source production claim is made.
