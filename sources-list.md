# Job board sources — audited against Actor dispatch

The repository defaults select 31 IDs across 30 runner groups. Two groups are skipped after access refusal. A maximum of 28 groups can collect offers. The retained limit defaults to five per source. Saved inputs and deployed builds may differ.

This list distinguishes configured sources, inactive code, manual import and candidates from their access-policy status. The repository schema defaults to 31 source selections, including the two Titans aliases handled by one adapter. A listing or working adapter is not proof of permission to collect or reuse third-party data. Source availability, saved Actor input and deployed version are not established by this repository snapshot.

The per-source cap limits retained, relevant, distinct offers after shared filtering and deduplication. It is not a request-count or runtime limit: adapters may fetch listings/details or run child-Actor queries sequentially, and upstream limits may stop the search before enough relevant offers are found.

## Working source changes

- Per-source quality reporting counts valid, duplicate, filtered and successfully written offers. The synthetic checks covered malformed data, empty and failed sources and partial Notion writes.

## Standard sources

| Source           | Implementation                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| jobs.cz          | External Apify Store Actor, called through src/sources.ts                                                                                                    |
| profesia.cz      | External Apify Store Actor, called through src/sources.ts                                                                                                    |
| getjob.cz        | Direct public IT listings; native postings only, shared filters and one source cap.                                                                          |
| startupjobs.cz   | External Apify Store Actor, called through src/sources.ts; see scope-specific restrictions below                                                             |
| linkedin.com     | External Apify Store Actor `BHzefUZlZRKWxkTck`, called through src/sources.ts; see restricted sources below                                                  |
| glassdoor.com    | External Apify Store Actor `t2FNNV3J6mvckgV2g`, called through src/sources.ts for internally authorized use only; see restricted sources below               |
| jobstack.it      | Own src/sources/jobstack.ts                                                                                                                                  |
| cocuma.cz        | Own src/sources/cocuma.ts                                                                                                                                    |
| cooljobs.eu      | Own src/sources/cooljobs.ts; matched detail supplies the location                                                                                            |
| jobsik.cz        | Own src/sources/jobsik.ts                                                                                                                                    |
| asociace.ai      | Own src/sources/asociace-ai.ts; structured or explicit employer data                                                                                         |
| datatalk.cz      | Own src/sources/datatalk.ts                                                                                                                                  |
| junior.guru      | Own src/sources/junior-guru.ts and runner                                                                                                                    |
| titans.cz        | Own src/sources/titans.ts; join.titans.eu is an alias, not a second source                                                                                   |
| cz.jooble.org    | Own src/sources/jooble.ts adapter to the official API                                                                                                        |
| dobraprace.cz    | Own src/sources/dobraprace.ts                                                                                                                                |
| hitprace.cz      | Own src/sources/hitprace.ts; see restricted sources below                                                                                                    |
| jenprace.cz      | Own src/sources/jenprace.ts                                                                                                                                  |
| prace-brigady.cz | Own src/sources/prace-brigady.ts                                                                                                                             |
| prace.katalog.cz | Own src/sources/prace-katalog.ts                                                                                                                             |
| jenfirmy.cz      | Own src/sources/jenfirmy.ts                                                                                                                                  |
| mpsv.cz          | Own src/sources/mpsv.ts; previously missing in this inventory                                                                                                |
| lever.co         | Own src/sources/lever.ts; official [public Postings API](https://github.com/lever/postings-api), five configurable employer boards, one shared source cap.   |
| greenhouse.io    | Own src/sources/greenhouse.ts; official [public Job Board API](https://docs.greenhouse.io/job-board.html), full published content and one shared source cap. |
| itjobs.cz        | Operator-published [RSS feed](https://www.itjobs.cz/cz/rss/) plus native complete HTML detail; one shared source cap.                                        |
| manpowerit.cz    | Own native public listing/detail parser; ID in explicit query retained; one shared source cap.                                                               |

Lever is a public published-job feed from selected employer boards, not a global job search engine. The configured initial boards were verified by direct JSON GET: [Oddin.gg](https://jobs.lever.co/oddin), [Quantlane](https://jobs.lever.co/quantlane), [Ataccama](https://jobs.lever.co/ataccama), [Keboola](https://jobs.lever.co/keboola) and [Integrators](https://jobs.lever.co/integrators.cz). Lever's documentation allows third-party collection of published postings; review employer-specific reuse rights and do not access nonpublic jobs. The source proposal has no separate city restriction, and uses the existing common filter and Notion writer.

Greenhouse is a public employer Job Board API, not a general jobs search engine. The configured initial boards were verified by direct JSON GET: [Similarweb](https://job-boards.greenhouse.io/similarweb), [Everpure](https://job-boards.greenhouse.io/purestorage), [Second Foundation](https://job-boards.greenhouse.io/secondfoundation), [Bloomreach](https://job-boards.greenhouse.io/bloomreach) and [Capco](https://job-boards.greenhouse.io/capco). Only one Second Foundation board is included. The API exposes full content without job-seeker login; no application or private endpoint is used. Confirm any source-specific reuse conditions. Existing city filters apply to explicitly listed locations and alternate job offices, and no Prague-only query is added.

ITjobs: the [live listing](https://www.itjobs.cz/cz/volna-mista-v-it/) displayed 23 vacancies; its RSS is linked by the operator. [Robots](https://www.itjobs.cz/robots.txt) disallows admin and head-image paths, not job paths. [Example native detail](https://www.itjobs.cz/cz/volna-mista-v-it/8179-integration-engineer-workato/) includes complete duties, requirements and offer sections not all present in RSS. Manpower IT: [listing](https://www.manpowerit.cz/hledam-praci/) displayed 32 vacancies, including regional Data & IT roles; [robots](https://www.manpowerit.cz/robots.txt) allows the general user agent, with individually named crawlers disallowed. No separate public employer-independent read API or explicit general collection prohibition was established for Manpower IT. These proposals use only public source paths; source-specific reuse scope still applies. Browser contract verified, Actor-style HTTP transport not verified.

[Jobs.cz](https://apify.com/shahidirfan/Jobs-cz-Scraper/input) receives one keyword and an optional city per call with details enabled. The adapter tries selected cities before an unrestricted pass if capacity remains. Every call uses a collection request slot. The final city and title checks apply to both passes.

[LinkedIn](https://apify.com/bebity/linkedin-jobs-scraper/input) receives a title, a location and a remaining row allowance. Duplicate rows use that allowance. The parent reads plain text from the returned record and makes no direct LinkedIn detail request. Confirm authorization for the intended collection and use before running it live.

[Jobstack](src/sources/jobstack.ts) uses category listings, with up to two pages per distinct mapped category. It reads structured fields within a single card and retains the original link-based fallback. No employer allowlist is applied. See [listing fields](DOCUMENTATION.md#jobstack-listing-fields) for the selection rules.

## Selected but skipped after access refusal

- **inwork.cz**: src/sources/inwork.ts exists; live source disabled after access refused.
- **tip-prace.cz**: src/sources/tip-prace.ts exists; live source disabled after HTTP 403. No bypass or public feed verified.

## Operator-authorized default adapters

- **contractors.cz** — native detail adapter. Public [listings](https://www.contractors.cz/cz/nabizene-pozice), [robots.txt](https://www.contractors.cz/robots.txt) and [service terms](https://www.contractors.cz/cz/obchodni-podminky) checked. Authorization is specific to the operator's use.
- **atmoskop.cz** — native browser DOM observed. Direct Actor-style HTTP transport remains unverified.

## Restricted sources — automated collection not permitted by default

The following sources have an explicit operator restriction relevant to automated collection. This is a source-policy inventory, not a legal determination or an assertion about any individual user's permissions. Any separately authorized API, export, or partner agreement must be assessed within its own scope.

- **LinkedIn** — the [User Agreement, section 8.2](https://www.linkedin.com/legal/user-agreement) restricts scraping/copying and unauthorized automated access unless separately permitted in writing. Existing Store Actor configuration is retained above; no independently authorized general job-listings read feed was verified in this review.
- **Indeed Czechia** — [Terms of Service](https://www.indeed.com/legal?hl=en) restrict automated access and extraction to expressly permitted uses, with a limited robots.txt crawling exception. The Actor implements this source as manual authorized JSON export only; no crawler or external fetch. The normalized input fields are countryCode, title and url, with optional company, location and salary. The manual path runs independently, uses the shared city/keyword filters, deduplication and limit, and previews in the dataset unless Notion writes are explicitly enabled. [Job Sync](https://docs.indeed.com/job-sync-api/) is for employers' postings, not an export feed.
- **Glassdoor** — the [Terms of Use](https://www.glassdoor.com/about/terms) restrict automated agents and extraction without express written permission. The repository wires the supplied Store Actor for the operator's internally authorized use only; this does not establish permission for public or other use. An [API agreement](https://www.glassdoor.com/crs/api/glassdoor-public-api-terms.pdf) would have its own access scope.
- **Welcome to the Jungle** — [job listings](https://www.welcometothejungle.com/en/jobs), manual discovery only. Individual Czech vacancies are visible on the global platform. The [Terms of Use, version 27 April 2026](https://www.welcometothejungle.com/en/pages/terms) prohibit automated scraping and copying outside the stated public-search-engine exception. No authorized read feed, enabled crawler or verified parser.
- **volnamista.cz** — [Czech job listings](https://www.volnamista.cz/), manual discovery only. Public search and detail pages are visible, but [robots.txt](https://www.volnamista.cz/robots.txt) disallows access for the wildcard user agent. [Terms, Article 4.24](https://napoveda.volnamista.cz/smluvni-podminky/smluvni-podminky-platne-od-17-2-2024/) distinguish personal backup copies from other reproduction requiring prior written consent. No authorized read feed, enabled crawler or verified parser.
- **Miton AI Linktree** — the [Linktree Terms, effective 5 July 2026](https://linktr.ee/s/terms), restrict automated collection from profiles and the platform; [robots.txt](https://linktr.ee/robots.txt) also disallows the fallback agent. The [Miton AI page](https://www.miton.cz/en/ai/) links to [curated Miton AI roles](https://linktr.ee/mitonai) for manual discovery. Individual roles must be verified before use. This restriction applies to Linktree, not a blanket claim about Miton or linked employer websites.

- **HitPrace.cz** — the [Terms, sections 9.3–9.4 (effective 20 December 2026)](https://www.hitprace.cz/obchodni-podminky/) restrict bulk downloading, copying and redistribution including automated collection without prior consent; ordinary search engines and purpose-published interfaces are exceptions. The configured adapter remains in the inventory; a separate authorization was not verified.

- **GigaPráce.cz** — [visitor terms, section 3](https://www.gigaprace.cz/obchodni-podminky) restrict bulk collection or copying of content without permission, subject to statutory rights. Public robots policy alone does not grant data reuse. No approved feed or enabled parser.

- **No Fluff Jobs** — [Czech data listings](https://nofluffjobs.com/cz/Prague?criteria=category%3Ddata), but the [official terms, §2(8)–(9)](https://nofluffjobs.com/static/No_Fluff_Jobs_Terms_and_Conditions.pdf#page=6) specifically restrict downloading/reuse and systematic collection of individual job ads. No public authorized general read feed verified. Manual discovery retained; no parser.
- **Skilleto.cz** — [current opportunities](https://www.skilleto.cz/suitableFor/mediors), including Brno and Prague; [user terms v3.0 effective 1 September 2026, Article 9.1](https://www.skilleto.cz/terms-of-service) prohibit automated downloading and further distribution. [Employer API](https://bo.skilleto.cz/) is advertised to fetch/publish positions on the employer website; its general job-reader scope was not verified. ATS integrations are publication feeds. Public robots sitemap does not override the restriction. No automated parser.

### Scope-specific restrictions

- **StartupJobs.cz** — the [B2B terms, section 10.2](https://www.startupjobs.cz/vop) restrict database extraction and reuse, whereas the public [robots.txt](https://www.startupjobs.cz/robots.txt) permits general-agent crawling outside specified admin paths. The B2C terms have a different scope. The applicable permission for this integration is not verified; the configured Store Actor remains in the inventory.
- **Jobs.cz** — [robots.txt](https://www.jobs.cz/robots.txt) disallows particular paths, including API paths; it is not a site-wide crawling prohibition or a data reuse license. Existing Store Actor configuration is retained.
- **Atmoskop.cz** — the previously checked [robots.txt](https://www.atmoskop.cz/robots.txt) restricts selected paths and a named crawler, rather than all general-agent public listings. Actor-style HTTP transport is still unverified.

- **CzechCrunch Jobs** — [listings](https://cc.cz/jobs/) link out to employer or other portal details, rather than supplying a native full ad ([operator description](https://cc.cz/nova-verze-czechcrunch-jobs-usnadni-zivot-inzerentum-kreditovy-system-urychluje-vyvesovani-pracovnich-pozic/)); [terms](https://cc.cz/podminky-uzivani/) restrict reuse outside personal purposes. Not a confirmed blanket automated-access ban; no complete native postings or authorized general read feed verified. Manual discovery until individual underlying-source access and reuse are established; potential duplicate aggregator.
- **Expats.cz** — [job listings](https://www.expats.cz/jobs/offers), including data roles. The [operator terms, Copyrights section](https://www.expats.cz/czech-news/article/expats-terms) restrict copying or reproducing site and third-party advertiser content without express authorization. This matters for the requested full-text Notion copies. No general approved read feed verified. Manual discovery retained; no automated full-text integration.

### Technical access refused — not a finding of a site-wide prohibition

- **Inwork.cz** — direct access refused in earlier testing. Skipped without requests.
- **Tip-prace.cz** — HTTP 403 in earlier testing. Skipped without requests. No verified alternative feed.

### Permission not verified

- **Práce za rohem (pracezarohem.cz)** — public native postings include full detail text (e.g. [BearingPoint Data Scientist & Senior Data Analyst](https://www.pracezarohem.cz/dl/jd/PZRG-f3cd42e9-9fec-4d31-9668-a65c977646df)), while some other listings originate from the labour office and can duplicate MPSV. Alma's [Czech job-board integration](https://integrations.almacareer.com/job-boards/czechia-job-ads-import-api/) publishes employer adverts; its [Teamio vacancy export](https://integrations.almacareer.com/teamio/vacancies-export-api/description-of-interface/) requires client-specific credentials and is not an open search feed. Current [general user terms](https://almacareer.com/legal/cz/podminky-pouzivani) were not readable through the review tool; no approved general-purpose listings read feed or reuse permission was established. Manual discovery retained; no parser or default activation. This is an unverified permission status, not a confirmed site-wide scraping prohibition.

For all other sources listed here, this review did not establish a general permission or prohibition. An inaccessible or unavailable robots.txt lookup is not evidence that the site forbids scraping. Existing configuration and successful collection are not proof of permission. Jooble uses its official API; its own access terms apply. Review specific intended paths, agreements and destination rights before live use.

- **Miton.cz** — its [careers page](https://www.miton.cz/kariera/) is a talent scout rather than a verified structured vacancy feed. See the separate Linktree restriction above. No approved automated feed or enabled scraper.

## Tracked for future evaluation

- **Inwork.cz** ([website](https://www.inwork.cz/)): retained in the inventory. The runner is skipped before collection.
