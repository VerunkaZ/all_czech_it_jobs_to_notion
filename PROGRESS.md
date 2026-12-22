# all-czech-it-jobs-to-notion: progress and verification

## ITjobs RSS and Manpower IT candidate integration — 22 December 2026

Two proposed main sources (26 repository defaults after the change); no other default settings altered. ITjobs public RSS, current listing (23 positions), same-ID numeric detail redirect, full three-section native detail and Brno location observed in browser. Manpower IT listing displayed 32 positions and the native query-based detail with full content, alternate work-location wording and application ID observed. Both use stable source IDs, exclude recruiter contact cards, retain the original detail URL and share title/city filtering, accepted cap and Notion writer.

TypeScript check and 7/7 focused synthetic tests passed, including the actual mocked main entrypoint, non-Prague selection, distinct Manpower IDs, original URL and full description passed to Notion only, 403/cross-host redirect refusal, one same-ID redirect for ITjobs, and bounded pagination. Browser layout contract observed; direct standalone terminal HTTP timed out, so no successful live Actor-style HTTP run is claimed. No live Apify, no actual Notion writes and no GitHub commit in this proposal.

The other four requested candidates were assessed: No Fluff Jobs (§2(8)–(9)) and Skilleto (Art.9.1) explicitly restrict systematic/automatic downloading; Expats.cz copyright clause requires express authority for copying job-ad content; CzechCrunch links out to the underlying ads, and the site's terms restrict reuse outside personal purposes (not a blanket scraping prohibition). These four remain source-inventory entries for manual or authorized feed review, without fake integrations. No provider credential or full real posting text is in tests or documentation.

## Greenhouse public Job Board API integration — 22 December 2026

Verified five public board responses via direct JSON GET `content=true`: Similarweb 41 published jobs, Everpure 467, Second Foundation 25, Bloomreach 50 and Capco 660 (1,243 total; 96 identified as Czech-location candidates by primary/office metadata in this snapshot). Second Foundation returns native EU-hosted job URLs. The canonical board is secondfoundation, not the overlapping sfweb. No accounts, application forms or candidate records were accessed. Actual source HTML was parsed successfully for all 726 rows from Similarweb, Second Foundation and Capco in a separate read-only sample: Similarweb Data Analyst (Big Data) 6,226 characters; Data Engineer - Big Data 7,033; Second Foundation Data Engineer 2,976; Capco Databricks Data Engineer in Brno 4,583. The other two boards' direct content fields were also observed, but not replayed through the parser in that sample. Results are point-in-time, not a hosted Actor run. Explicit job-specific alternate offices are retained (unless the posting location states an exclusive restriction), so a role offered in Bratislava and Brno is eligible when Brno is selected; a foreign-only role is not converted into a Czech role.

The new source registration uses the same shared filters, cap, duplicate checks and Notion writer. TypeScript check passed; 8 Greenhouse and 9 Lever focused tests passed. The mocked main test verifies a Brno-office match with Bratislava primary, rejects Prague-only/foreign-only roles, and sends full decoded description and original URL to the Notion card without including its text in the parent dataset. No real Notion writes or Apify deployment or paid live run occurred.

## Lever public Postings API integration proposal — 22 December 2026

Five real employer boards responded directly to public JSON GET requests: Oddin 24 jobs (8 Czech), Quantlane 2 (2 Czech), Ataccama 23 (8 Czech, including Brno), Keboola 3 (3 Czech), Integrators 4 (4 Czech). The adapter also parsed all 56 published rows in a separate read-only sample; 25 had Czech locations. This is a point-in-time sample, not the result of a scheduled Actor run or a guarantee of future coverage. Examples of parsed full description lengths: Oddin Junior BI Analyst 3,728 characters; Quantlane Data Engineer 2,510; Ataccama AI Engineer 5,766; Keboola AI Transformation Consultant 6,696; Integrators Data Engineer 2,431. Keboola and Integrators examples had empty descriptionPlain fields but populated structured lists; joining all documented parts avoids losing those postings. The default source proposal applies common city/title filters without a fixed Prague query and includes the public board list in the input schema.

TypeScript check passed. All 20 tests across the Lever (9) and existing Contractors/Atmoskop (11) focused test files passed. The Lever main entry-point test simulates Notion create/description-link requests and Apify storage, verifies the Brno selection rejects a Prague-only row and keeps the full list-only text out of the parent dataset. Unit tests cover the global/EU host, bounded pagination, list-only content, malformed/truncated records, URL matching, mixed/remote locations, duplicate removal and the source cap. No live Actor, real Notion writes or deployment occurred.

## Remaining source inventory review — 22 December 2026

Prace.centrum.cz was removed from the current source inventory at the owner's request: a direct request to the root returned HTTP 302 to the general Centrum.cz homepage, the current Prague regional endpoint timed out, and the cached regional listing showed 20 of 20 job links leading to Prace.cz (no native detail). This is a duplicate/unavailable source finding, not a scraping prohibition. Prace.cz had already been retired. No source adapter or selection was affected.

GigaPráce remains restricted by its visitor terms section 3; Práce za rohem remains manual discovery pending a permitted public read feed or agreement. Its public native postings can contain complete descriptions, but Alma's job-board interfaces cover employer publication and client-specific exports, not an unrestricted public job search. No parser was added for either.

## Proposed Contractors adapter — 22 December 2026 (not activated)

Verified the public listing page and a native detail by ordinary browser. The wildcard robots policy disallows internal paths including /api/ but not /cz/nabizene-pozice. The published service terms did not provide an explicit automated-data license; review intended reuse before activation. Observed pagination uses a labelled next-page link with ?start=6. The job detail contains a dedicated contract-inner block with the introductory description, responsibilities, requirements, pay and benefits, while the application form is separate. The candidate requires active status and matching heading, location and full description. No default selection or Console enum is changed. TypeScript check and five targeted synthetic tests passed (including the actual main entry point with simulated storage and Notion endpoints). A direct raw HTML listing response showed six cards and the expected next-page aria label. A subsequent direct listing request timed out; the real native detail parsed successfully from raw HTTP HTML (2,588 description characters, requirements included, application form excluded). Hosted Actor fetch reliability remains unverified. No live Actor or Notion write was run.

The owner explicitly removed prace.kurzy.cz from the source inventory on 22 December 2026: it republishes labour-office vacancy lists already covered by MPSV. A direct page request displayed a human-verification screen. No redundant crawler was added; the MPSV adapter and selection are unchanged. GigaPráce offers relevant vacancies but its published visitor terms section 3 restrict bulk extraction or copying without approval; no approved feed was established and no crawler was written.

## Proposed Atmoskop adapter — 22 December 2026 (not activated)

Public Atmoskop listings (https://www.atmoskop.cz/prehled-pracovnich-pozic) and individual native UUID detail links are observable; public pagination uses /2 and onward. robots.txt does not disallow the public listing/detail paths, but disallows /graphql/. Ordinary browser inspection observed 25 internal detail anchors (13 unique UUID URLs) and a link to /2. A public Category Manager detail contained no JobPosting JSON-LD, but had a single matching heading, an employer/location header, an application link carrying the same job ID, a separate full posting body, benefits and structured dt/dd role metadata. The revised parser recognizes that DOM layout, with JSON-LD as a fallback for other templates. It requires a complete description, employer, and location, and fails closed on unknown layouts. Direct raw HTTP delivery remained unreliable in the development environment, so hosted fetch coverage is not established. The source is not in the default input. Corporate careers/Jobs.cz links are excluded rather than counted as distinct native offers. The candidate uses shared filters and the existing Notion writer, has a fixed five-listing-page and 40-detail-call bound, stops on refusal, and does not use proxies.

Miton career page is a talent scout. Its AI page (https://www.miton.cz/en/ai/) links to https://linktr.ee/mitonai, a curated page with some individual roles and generic career links, but Linktree robots.txt explicitly disallows scraping by the fallback user agent. No approved machine-readable vacancy feed was identified. No Miton adapter is activated.

Verification in this proposal: TypeScript compile passed; 6/6 focused tests passed, including a sanitized structurally faithful native detail and the real main entry point with mocked source, storage and Notion endpoints. No live Actor, remote Notion write or paid request was executed.

## Source inventory cleanup — 22 December 2026

Profesia.sk and Prace.cz were explicitly retired from the tracked source inventory. Neither was an active adapter, dispatch entry, or default input selection before this cleanup. Profesia.sk had previously been retained for future evaluation; Prace.cz had previously been excluded because of overlap with Jobs.cz. Their current catalogue references and the Prace.cz example in the canonical-ID comment were removed. The Czech Profesia.cz integration, Jobs.cz and all other source selections remain unchanged (22 standard selections). No parser behavior, Actor configuration, or tests were changed; no build or live run was performed.

## Current source review — 22 December 2026

Reviewed GitHub main revision [`7f61f44`](https://github.com/VerunkaZ/all_czech_it_jobs_to_notion/commit/7f61f446ed36aa580fefd76e71d6ed616abba907). The LinkedIn runner changed from a bundled search to sequential query/location pairs with a remaining result budget and a Czech Republic fallback. The implementation, input schema, pipeline, Notion mapping and project structure have now been reconciled in the documentation.

This was a static repository review, not a test execution or an Apify deployment. There are 11 test files with 48 declared test cases; two LinkedIn assertions still expect the earlier bundled call. No GitHub Actions workflow/run is present for the reviewed revision. The full suite and live behavior of this revision are therefore not verified.

### Current implementation versus remaining verification

| Area          | Implementation                                                                                      | Remaining verification or limitation                                                                 |
| ------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Sources       | 22 standard selections; Titans aliases share a runner. Manual authorized Indeed export is separate. | Source-by-source access, availability and coverage depend on the actual run.                         |
| Filtering     | Shared city/title filters and runner caps; some internal prefiltering.                              | Console defaults differ from a direct empty JSON input; searchQueries is not a Console schema field. |
| Deduplication | IDs, prior successful writes and exact existing Notion URLs.                                        | Different URLs can still duplicate; overlapping runs are not protected atomically.                   |
| Descriptions  | Shared enrichment, one redirect, metadata-only parent dataset, Notion page toggle.                  | Not every source/detail returns a verifiable description; child datasets are independent.            |
| Notion        | Page creation and optional description URL shortcut.                                                | Latest live target database schema, full descriptions and shortcut readback are unverified.          |
| Maintenance   | TypeScript project, Vitest test suite, npm scripts.                                                 | Stale test assertions, no lockfile, CI workflow, standalone LICENSE file or lint configuration.      |

### Next verification milestones

1. Reconcile stale tests and run the complete local suite; record exact revision, commands and results.
2. Test source-level failures, shared filtering and metadata projection, detail-resolver safeguards, existing-URL pagination and Notion rate limiting independently of live writes.
3. Run a small authorized sample, compare original postings with Notion descriptions, record per-source coverage and inspect both metadata and child-storage behavior.
4. Enable regular scheduling only after the actual run configuration and output are validated.

## 21 December 2026 — recorded implementation update

The shared description step, retained source-provided text, rich-text Notion Source property, per-page failure handling, 22 standard source selections and default cap of 30 were documented in this checkpoint. The historical entry reported focused test and TypeScript build success, with eight existing full-suite failures. No live collection or Notion write was run. Those results are not fresh evidence for the 22 December revision.

## 20 December 2026 — Apify build 0.1.92 public checkpoint

- Captured Cocuma and Jobstack HTML recovered 4,487 and 1,361 characters respectively.
- TypeScript compiled and all 11 targeted description and offer-field tests passed.
- Full suite: 28 passed, 8 failed, including older source tests, a Titans ID mismatch and MPSV timeout.
- No live collection or Notion write occurred in this verification. JavaScript-only details remained unsupported; full description coverage was unresolved.

## Earlier historical milestones (November–December 2026)

The following notes retain the statuses as they were recorded at the time; terms such as "pending" do not necessarily describe the current revision.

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

### Earlier live observations

- Jobs.cz was tested live with 2–19 items per run; company, location and salary were frequently empty.
- Profesia.cz wrote one item to Notion; no hits for "bi developer" or "machine learning" were reported on 19 November.
- The 19 November Notion run included six junior.guru and nine DataTalk rows.
- Several early records had incomplete fields and examples of apparent cross-source duplication. Open join.titans.eu projects still needed end-to-end verification in the November test; pagination covered only the first eight pages.
- A credential exposure was recorded in the early project history. Rotate any exposed credential and keep replacement tokens in secret environment variables; never reuse an exposed value.

The detailed incident causes, technical fixes, and build history are preserved in [DOCUMENTATION.md](DOCUMENTATION.md). See the [source inventory](sources-list.md) for tracked portals, and [Notion setup](NOTION-PAGE.md) for the current mapping.

## 2026-12-22 – proposed shared description and identity reliability

Read-only source audit at GitHub commit `60ddcf0` identified missing source-native descriptions, early seen/URL suppression, query-ID collisions, and old Notion link/placeholder behavior. The proposed isolated changes preserve MPSV published text, reuse already obtained detail text, deduplicate verified aliases and add opt-in empty-card backfill with mocked readback. Merged with the ITjobs and Manpower IT source changes after review. Local TypeScript check passed; 87 scoped synthetic tests passed across 22 test files, including all new integrations and the existing-card backfill regression. No new regression was observed in the scoped suite. No hosted Apify build/run or live Notion changes. All-source completeness awaits source-specific fixtures and permitted end-to-end verification.

## 2026-12-22 – refactor stage 3: description completeness and recovery

The audited description path now distinguishes complete, partial and missing text. Real excerpts are preserved and labelled as incomplete in Notion; missing text is deferred without creating an empty page. The named database-specific pending store contains metadata only. Selected and filter-matching pending vacancies are retried even without rediscovery, with oldest attempts first. Exact identity checks protect existing cards; an unchanged generated partial block is removed only after complete text and the original URL have been independently read back. Ambiguous writes and manually changed bodies require review. Large descriptions are written in bounded requests, including a synthetic 198,001-character regression case. Legacy empty-card repairs remain opt-in.

Test-first regressions were reproduced before implementation. TypeScript, 169 scoped offline tests, four tooling contracts, the large-description contract and the offline Actor smoke check passed. No source collection, hosted Apify build, live Notion write or source activation was performed. Full live coverage and cross-run atomicity are not established.

## 2026-12-22 – refactor stage 4: operational reliability

The global processing budget defaults to 500 candidates (range 1–1,000), applies after relevance/identity filtering, interleaves sources, and includes pending recovery. It does not impose a new upstream request cap. The target database schema and complete URL index are checked before source collection. Notion requests have a 20-second deadline; transient read errors are retried with bounded delays, and ambiguous writes are not resent. A long Retry-After stops the request. Runtime logs distinguish retained, processed, deferred, created, verified partial/complete, backfilled and unverified outcomes, using sanitized source diagnostics.

Test-first regressions were reproduced before implementation. TypeScript, 183 scoped offline tests, four tooling contracts, the large-description contract and offline Actor smoke check passed. The operator explicitly confirmed non-overlapping runs as the operating assumption, so no additional locking mechanism was introduced. Source execution remains serial; existing source discovery budgets apply. No hosted Actor build, source collection, Notion write or source activation was performed.

## 2026-12-22 – refactor stage 5: dependency security and quality

Removed unused direct `@crawlee/cheerio` and `@apify/eslint-config`. The current registry audit before removal reported 21 affected dependency entries (15 high, 6 moderate); removal reduced them to 16. The reviewed Apify SDK 4.0 migration further reduced both production and full audits to 11 affected entries (8 high, 3 moderate, no critical). Remaining root advisories concern `css-what` (three) and `parse5` (one); the current Cheerio dependency ranges have no supported in-range correction. npm proposes downgrading Cheerio to 0.22.0, which was deliberately not applied. See [SDK v4 migration notes](https://docs.apify.com/sdk/js/docs/upgrading/upgrading-to-v4).

The production image keeps SDK-native optional packages installed. Missing Actor input retains the prior default behavior, while invalid/decryption/transport errors are not swallowed. A real SDK test proves local input and named retry-store persistence across two separate processes with network disabled. SDK 4 production-only installation and the real offline Actor startup with an empty source selection passed.

TypeScript, 185 scoped offline tests, seven tooling contracts, the large-description contract and offline startup passed. ESLint reports zero errors and 51 warnings. Mechanical formatting was limited to the audited application and approved documentation; four files still have formatting debt because their excluded portions or source inventory/Actor metadata were kept intact. The formatting check is not falsely marked green. No Docker daemon or hosted Apify build was available for verification. No live collection or Notion write was performed. Source activation is unchanged pending the operator's separate authorization-gate decision.

## 22 December 2026 — Notion schema compatibility regression

The operator's hosted test stopped before collection with `Notion database property mismatch: Source`. Read-only inspection of the existing target database confirmed that Source is Select, while seven other required properties match the validator. Both the old page writer and the new preflight assumed rich text. A synthetic schema fixture reproduces the observed property names/types; the Actor entry-point test failed before the fix with the same error. The writer now selects the property payload based on the verified schema type and retains support for rich-text databases. The mock endpoint rejects mismatched payloads; the test verifies the correct source value, unchanged optional properties, whole description, original URL and metadata-only dataset. No live Notion write or schema update was performed by this change. A new hosted test is required to verify integration permissions and actual write/readback.

## 22 December 2026 — Cross-run regression tests and source limits

The full pipeline is now exercised with synthetic responses matching the actual Select-based Notion property types, plus a separate rich-text compatibility test. A test with distinct hosted-run default stores reproduced a duplicate from two original URLs resolving to the same employer posting. The fix persists bounded, verified URL/page identity metadata in the existing destination-specific named store; aliases are valid only when the original URL still points to the exact unique Notion page. Deleted pages or cards whose stored original URL changed are not treated as present. No description body is stored in this index. This is not semantic or concurrent-run deduplication.

Two additional RED tests reproduced selection failures in CoolJobs and Titans: a first out-of-city detail consumed the accepted-offer cap. Both now apply the shared filter and deduplicate identities before the result cap, with bounded discovery (CoolJobs up to 12 front-page details; Titans up to eight pairs of listing pages and 60–500 detail candidates depending on the configured limit). Titans also avoids counting the same reference more than once. A GetJob entry-point fixture checks native-board filtering, one employer redirect, full description and original URL in Notion, with metadata only in the dataset. These are synthetic transport/readback tests, not evidence of live source coverage or permission. No real Notion writes or Apify run were performed.

Verification scope: simulated Actor entry-point collection and Notion write/readback is covered for the native Atmoskop, Contractors, Lever, Greenhouse, ITjobs, Manpower, CoolJobs and GetJob paths. The multi-run recovery test uses synthetic normalized offers from two adapter entry points. Other source adapters have individual parser, discovery or shared-path coverage where fixtures exist; not every source has an independently verified full-detail endpoint fixture. A live run remains a separate acceptance gate.
