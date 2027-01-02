# all-czech-it-jobs-to-notion: progress and verification

## 2 January 2027 — proxy, Glassdoor, relevant-offer limit and descriptions (debugging)

Live runs by the operator on 2 January 2027 verified: Glassdoor through `valig/glassdoor-jobs-scraper` returns offers for English city names (Praha returned zero rows, Prague returned 23 rows and 4 relevant offers written to Notion); the previous bebity Glassdoor Actor was broken (502, no successful runs in 30 days). Inwork.cz and tip-prace.cz returned HTTP 403 in those runs.

Code changes on `debugging` (through `6db0383`): opt-in datacenter proxy via `proxyConfiguration` + `proxySources` for eligible direct sources and StartupJobs, custom proxy URLs rejected, no silent direct fallback; inwork.cz and tip-prace.cz are no longer skipped as refused and inwork uses the shared datacenter proxy instead of a residential one; `maxItemsPerSource` counts relevant offers with raw downloads capped at 10x the limit; Glassdoor HTML descriptions are converted to text; description extraction covers Jobsik, Prace-brigady, CoolJobs and beta.jobs.cz detail bodies; HitPrace descriptions enabled by the operator; external description pages from Asociace AI, DataTalk and junior.guru retry once through the proxy when listed in `proxySources`; source failure logs include the concrete error message; `.gitignore` added. Build, lint, formatting and 327/327 tests passed, CI green.

Not verified by a live run yet: inwork/tip-prace collection through the datacenter proxy, the relevant-offer limit end to end, and description coverage after the extraction changes. Check `DESCRIPTION_COVERAGE` and `SOURCE_QUALITY` in the next run log.

LinkedIn now searches a city named in both Czech and English (Praha/Prague and the other pairs Glassdoor already mapped) only once, and runs the queries for one city in parallel waves of up to four child runs, keeping query order, the relevant-offer limit, the 10x raw cap and the request budget; one failed query no longer loses the others. Four queries for Praha+Prague drop from eight sequential child runs to four parallel ones. Build, lint, formatting and 335/335 tests passed; no live LinkedIn run verified the timing yet.

Offers are now written incrementally: each finished source joins a serialized write queue (selection with a cross-source claim registry, enrichment, backfill, `DESCRIPTION_COVERAGE`, dataset push, Notion write, per-source `NOTION_SYNC` summary and seen-ID persistence) while the two collection workers continue, so an interrupted run or one source's failed write no longer loses completed sources. The first source to finish wins a cross-source duplicate. Build, lint, formatting and 339/339 tests passed; no live run verified the incremental write yet.

## Debugging branch at [0034ca1](https://github.com/VerunkaZ/all_czech_it_jobs_to_notion/commit/0034ca10481a1f1b52654b5dee069276151ea8cf)

The branch starts from `main` at `637c525`. Jobs.cz now sends a city before trying an unrestricted search with remaining capacity. LinkedIn accepts additional plain-text field names without a direct detail request. Jobstack reads structured card fields before trying the original parser.

[Offline fixtures](test/debugging.test.ts) cover the Prague and remote request sequence, plain text selection and rejection of HTML or flagged text, and employer and city fields outside a Jobstack link. See the [workflow for the implementation commit](https://github.com/VerunkaZ/all_czech_it_jobs_to_notion/actions/runs/52848855600) for the check results. No live run verified the child output fields, remote coverage, cost, Jobstack markup or Notion delivery for this revision.

## Earlier verification records

### Jobs.cz and Jobstack workplaces — offline verification

Four regression cases failed on `209b39c` and passed after the fix. With no city supplied, the compiled Actor kept one Prague vacancy per source and rejected both out-of-city fixtures. Both simulated Notion cards contained the expected text and original links. The dataset contained metadata only. Live coverage, child pricing and existing cards were not tested or changed by this replay.

## Source selection and Notion preflight — offline verification

Fifteen new cases reproduced missing checks or incorrect selection before the change. Console defaults, prefill and direct runs now agree on 31 automated source IDs. Two refused sources are skipped without requests. The manual import remains separate. All 260 scoped tests and 26 independent offline source replays passed. The compiled local SDK simulation checked the schema before collection and delivered the expected Czech sections and original URL to a simulated card. Hosted collection and delivery remain unverified.

## Eligible search limits and input validation — offline verification

Fourteen new cases reproduced early stops, lost matches on follow-up failures or input errors discovered too late. All 245 scoped tests and 26 independent offline replays passed after the changes. For each of Jobs.cz and Profesia, the compiled Actor kept three distinct Prague matches after an out-of-city first query. Simulated child calls requested three, three and one slots. No live cost or coverage was measured.

## Description sections and JSON-LD parameters — offline verification

Three entry-point cases failed before the fix. Two kept only the structured introduction. One ignored a JSON-LD script with a charset parameter. All 229 scoped tests and 26 independent offline source replays then passed. A compiled local SDK run followed a synthetic junior.guru listing to a Jobs.cz detail and delivered the Czech body, requirements, benefits and original URL to one simulated Notion card. Only metadata reached the dataset. These fixtures do not identify the cause of any individual live omission.

## Child run diagnostics — offline verification

Five regression cases initially reported `ok` after unsuccessful child runs. All 221 scoped tests and 26 independent offline source replays passed after the fix. In a separate compiled entry-point replay, five simulated failed runs produced an empty dataset and a failed source report. The reported costs were preserved. No live requests were made.

## Dataset output contract — offline verification

Both output tests failed on the missing definitions before the change. The Actor now links to the default dataset and describes its metadata fields. The build, lint, 215 scoped tests and 26 independent offline source replays passed. The compiled entry point produced two local SDK rows from a synthetic import without a Notion write. The schema accepted both rows and rejected fixtures containing description text, internal diagnostics, stored IDs or a missing original URL. Hosted schema loading, Store testing and live coverage remain unverified.

## Structured introductions — offline verification

The Actor kept only a 16-character introduction in a synthetic detail that also contained requirements and benefits. One new test failed and 12 guards passed before the fix. All 213 scoped tests and 26 independent offline replays passed afterwards. The compiled entry point recovered from a simulated timeout and HTTP 503, fetched the Brno detail once and created one card with the expected Czech sections and original link. The dataset contained metadata only. This does not verify live source coverage or production delivery.

## Notion read recovery — offline verification

On `63cc7d3`, seven new checks failed. The Actor stopped on transient reads and had no request deadline. The corrected build passed 200 scoped tests, including read recovery at the same cursor, rejection of permanent failures and no replay after an uncertain create or append. The compiled entry point delivered and verified 129 blocks with a simulated 429. No live services were used.

## Automated checks

On `e61c375`, ESLint reported 53 explicit `any` errors (15 in source files and 38 in tests). Typing the source records and simulated payloads cleared all 53 without changing the lint rules. The compiled Actor JavaScript matched the baseline byte for byte. Prettier still reported 73 files. Generated `dist/` is excluded. No bulk formatting was applied.

The workflow uses Node 24, read-only repository permissions and no service credentials. The test process blocks ordinary Node socket connections and global fetch. Local scoped verification passed 189 tests with this guard. CI runs the full test command and reports lint, formatting and audit failures independently. A passing scoped run does not establish a passing workflow.

## Locked installs — offline verification

On `1e24392`, `npm ci` and `npm audit` failed without a lockfile. A fresh resolution would have changed 25 entries. Resolving against the original installation time preserved every version and path across 520 locked entries, each with a registry URL and SHA-512 integrity value.

Node 24.24.0 and npm 11.21.3 installed the development and production trees separately. The build, 189 scoped tests and 26 independent offline replays passed. The production-only install ran the compiled entry point with local SDK storage and simulated services, including the 129-block delivery. Docker was unavailable. The [locked dependency audit](DOCUMENTATION.md#dependency-audit) remains open.

## Notion pagination — offline verification

On `f20e792`, 11 new tests failed. An incomplete URL lookup could allow collection to start, an unconfirmed empty card could receive a backfill, and a conflicting last cursor could pass readback. The Actor now rejects invalid pagination, detects repeated cursors and reports invalid lookup JSON without the response body. A valid continuation after an empty query page still finds the duplicate on the next page.

TypeScript, 189 scoped tests, 26 offline replay cases and the compiled 129-block delivery check passed. All endpoints were simulated. Request timing, retry rules, properties and stored state are unchanged.

## Description coverage — offline verification

On `28312f6`, 13 of 18 new tests failed. The Actor lost the distinction between absent text, previews, oversized responses and failed requests. It missed refusals on linked employer details and rejected a single body marked by two nested selectors. The remaining five tests protected against unrelated, hidden, ambiguous or truncated text.

After the changes the build, 177 scoped tests and 26 independent offline replay cases passed. In a separate compiled run with three synthetic Brno offers, the simulated endpoint received one full Czech description with the original URL and two link-only cards. Only the complete offer was marked seen. A separate 129-block delivery still passed the simulated 429 and readback checks. No live source coverage or production writes were verified.

## Collection limits — offline verification

On `7494aa5`, all 17 new limit tests failed. A one-request budget allowed three child starts and the deadline fixture started five calls instead of finishing the two in flight. Initial guards prevented excess calls but lost some earlier results or reported an HTTP failure. The corrected adapters retained parsed offers and identified interrupted collection. A separate replay exposed five failures with synchronous fixture responses. Awaiting the result inside the shared limit handler restored all 26 replay cases without changing the fixtures.

The build and 159 scoped tests passed. The compiled entry point with a one-request limit skipped the second simulated board and verified all 129 blocks including the original URL after two successful appends, a simulated 429 and four readback pages. Local SDK checks verified metadata-only output and seen IDs. These simulations establish neither live coverage nor savings. No deployment or live write was performed.

## Source work and redundant requests — offline verification

Starting from `f7451d0`, four failing measurement tests passed after adding source counters and delivery timings. Four further regressions reproduced repeated searches and premature detail reads. With a cap of three, the ITjobs and Manpower IT fixtures each made seven detail requests before the change and four afterwards. The final selection contained all three new matching offers. The Cooljobs fixture used its single detail slot for the matching title.

TypeScript built successfully and 131 scoped tests passed. A separate offline replay covered 26 configured IDs, including both Titans aliases. The compiled Actor also ran with local SDK storage, simulated listings and a simulated Notion endpoint. These checks do not measure live speed, charges or coverage. No new spending limits were set.

## `refactor-reset` branch — offline verification and docs sync

Compared with `main` at `9e9f29e`, `refactor-reset` at `ee405c9` aligns runtime defaults with the Console (Praha, five offers, role defaults), filters and deduplicates before applying its retained-offer cap, applies the same hybrid city rule across locations, and writes the Notion Source property as a Select. Source selection is unchanged. The cap limits retained offers, not source requests or sequential child-Actor/query/detail work, so it does not guarantee a faster run.

Read-only inspection confirmed the required Notion Source Select. The compiled Actor sent synthetic Brno offers through the Lever adapter to simulated Notion endpoints. Tests exercise long descriptions, bounded appends, payload byte limits, 429 retry, paginated readback, altered content/link, and ambiguous lost responses. `npm run build` passed; `npm test` passed 124/126 tests, with the same two LinkedIn assertions expecting the older bundled request. `npm run lint` fails because there is no ESLint flat config; `npm run format:check` reports 73 files needing formatting. No live collection, database writes or deployment were performed. Other sources still need individual end-to-end verification. Documentation was reconciled with the branch code; no implementation changes were made as part of this docs update.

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

## Previous main-branch review — 22 December 2026 (superseded)

This earlier static review was based on main at `9e9f29e`, before the `refactor-reset` changes. Its implementation counts, Notion mapping and test observations below are superseded by the branch snapshot above.

The main snapshot already used sequential LinkedIn query/location searches with a remaining raw-result budget and a Czech Republic fallback. It also wrote the Notion Source property as rich text and did not append oversized descriptions in batches. There is no GitHub Actions workflow; no live source run or Notion write is established by local tests.

### Main snapshot at `9e9f29e`

| Area          | Implementation                                                                                             | Remaining verification or limitation                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Sources       | 27 default selections; Titans aliases share a runner. Manual authorized Indeed export is separate.         | Source-by-source access, availability and coverage depend on the actual run.                                                               |
| Filtering     | Source adapters and the parent capped raw/unique results before the shared city/title filters.             | Irrelevant results could consume capacity before relevant offers were found; upstream query and child-Actor limits also bounded discovery. |
| Deduplication | IDs, prior successful writes and exact existing Notion URLs.                                               | Different URLs can still duplicate; overlapping runs are not protected atomically.                                                         |
| Descriptions  | Shared enrichment, up to two hops for Jobs.cz, one otherwise, page-body toggle.                            | Not every source/detail returns verifiable text; metadata-only pages have no explicit pending marker; child datasets are independent.      |
| Notion        | Source property written as rich text; descriptions were included in the create-page request when they fit. | No append batching for oversized descriptions; live target schema and real writes were unverified.                                         |
| Maintenance   | TypeScript project, Vitest suite, npm scripts.                                                             | No lockfile, CI workflow, standalone LICENSE file or ESLint config; LinkedIn tests are stale.                                              |

### Next verification milestones

1. Reconcile the two stale LinkedIn expectations and establish a clean full-suite result.
2. Reduce run time by measuring per-source request/child-Actor counts and timings; the result cap alone does not bound this work.
3. Run a small authorized sample, compare original postings with Notion descriptions, record per-source coverage and inspect both metadata and child-storage behavior.
4. Confirm the target database's Source Select options and test long-description writes before deploying the branch.
5. Enable regular scheduling only after the actual run configuration and output are validated.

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
