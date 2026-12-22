# Job board sources — audited against Actor dispatch

This public source snapshot is based on Apify build 0.1.92. Inwork is tracked in the source inventory for future access changes, but is not part of this snapshot's default run. The existing Profesia.cz integration and the legacy Inwork files are unchanged.

This list distinguishes live sources, inactive code, manual import and candidates. The saved regular input has 22 source selections, including the two Titans aliases handled by one adapter. A listing here does not grant rights to reuse third-party data.

## Working source changes

- Per-source quality reporting counts valid, duplicate, filtered and successfully written offers. The synthetic checks covered malformed data, empty and failed sources and partial Notion writes.

## Standard sources

| Source | Implementation |
| --- | --- |
| jobs.cz | External Apify Store Actor, called through src/sources.ts |
| profesia.cz | External Apify Store Actor, called through src/sources.ts |
| getjob.cz | Direct public IT listings; native postings only, shared filters and one source cap. |
| startupjobs.cz | External Apify Store Actor, called through src/sources.ts |
| linkedin.com | External Apify Store Actor `BHzefUZlZRKWxkTck`, called through src/sources.ts |
| jobstack.it | Own src/sources/jobstack.ts |
| cocuma.cz | Own src/sources/cocuma.ts |
| cooljobs.eu | Own src/sources/cooljobs.ts; matched detail supplies the location |
| jobsik.cz | Own src/sources/jobsik.ts |
| asociace.ai | Own src/sources/asociace-ai.ts; structured or explicit employer data |
| datatalk.cz | Own src/sources/datatalk.ts |
| junior.guru | Own src/sources/junior-guru.ts and runner |
| titans.cz | Own src/sources/titans.ts; join.titans.eu is an alias, not a second source |
| cz.jooble.org | Own src/sources/jooble.ts adapter to the official API |
| dobraprace.cz | Own src/sources/dobraprace.ts |
| hitprace.cz | Own src/sources/hitprace.ts |
| jenprace.cz | Own src/sources/jenprace.ts |
| prace-brigady.cz | Own src/sources/prace-brigady.ts |
| prace.katalog.cz | Own src/sources/prace-katalog.ts |
| jenfirmy.cz | Own src/sources/jenfirmy.ts |
| mpsv.cz | Own src/sources/mpsv.ts; previously missing in this inventory |

LinkedIn uses the Store Actor with one title search, a location, and a per-run row limit. The adapter is wired into the standard source list; confirm that your intended collection and use are authorized before running it live.

## Implemented, not in the regular live input

- **inwork.cz**: src/sources/inwork.ts exists; live source disabled after access refused.
- **tip-prace.cz**: src/sources/tip-prace.ts exists; live source disabled after HTTP 403. No bypass or public feed verified.
- **Indeed Czechia**: implemented as manual authorized JSON export only; no crawler or external fetch. The normalized input fields are countryCode, title and url, with optional company, location and salary. The manual path runs independently, uses the shared city/keyword filters, deduplication and limit, and previews in the dataset unless Notion writes are explicitly enabled. [Job Sync](https://docs.indeed.com/job-sync-api/) is for employers' postings, not an export feed. [Indeed terms](https://www.indeed.com/legal).

- **atmoskop.cz** — conservative candidate adapter for explicit selection in this proposal; not default; current native browser DOM observed, direct Actor-style HTTP transport unverified.

## No parser or approved live adapter (9)

- **miton.cz** — careers page is a talent scout; official [Miton AI page](https://www.miton.cz/en/ai/) links to the [curated Miton AI roles on Linktree](https://linktr.ee/mitonai), a manual discovery resource whose robots.txt disallows fallback-agent scraping. Individual roles must be verified before use. No approved automated feed or enabled scraper.
- **Welcome to the Jungle** — [job listings](https://www.welcometothejungle.com/en/jobs), manual discovery only. Individual Czech vacancies are visible on the global platform. The [Terms of Use, version 27 April 2026](https://www.welcometothejungle.com/en/pages/terms) prohibit automated scraping and copying outside the stated public-search-engine exception. No authorized read feed, enabled crawler or verified parser.
- **volnamista.cz** — [Czech job listings](https://www.volnamista.cz/), manual discovery only. Public search and detail pages are visible, but [robots.txt](https://www.volnamista.cz/robots.txt) disallows access for the wildcard user agent. [Terms, Article 4.24](https://napoveda.volnamista.cz/smluvni-podminky/smluvni-podminky-platne-od-17-2-2024/) distinguish personal backup copies from other reproduction requiring prior written consent. No authorized read feed, enabled crawler or verified parser.
- **pracezarohem.cz**, **gigaprace.cz**, **prace.centrum.cz**, **prace.kurzy.cz** — not implemented. Verify a permitted, useful source before reconsidering.
- **Contractors.cz** — [Czech IT listings](https://www.contractors.cz/cz/nabizene-pozice); no approved feed for this integration verified.
- **Glassdoor** — requires an authorized route for automated collection and the destination. [Terms](https://www.glassdoor.com/about/terms-2025-11-19/) · [API terms](https://www.glassdoor.com/crs/api/glassdoor-public-api-terms.pdf).

## Tracked for future evaluation

- **Inwork.cz** ([website](https://www.inwork.cz/)): retained in the inventory. The existing repository files stay unchanged and it is not selected by default.
