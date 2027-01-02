# Czech IT & Data jobs to Notion

Apify Actor (TypeScript, Node 22+, ESM) that collects new Czech IT and data job offers twice a day, filters them for relevance, stores them in the Actor's dataset, and creates one Notion page per new offer. Entry point: `src/main.ts`. Full design and Notion setup: `DOCUMENTATION.md`. Status and open items: `PROGRESS.md`. Planned sites: `sources-list.md`.

Before the first change in a session, read `PROGRESS.md` so you know which sources are live and which are untested.

## Commands

```bash
npm install          # install dependencies (ask first, see Ask first)
npm test             # vitest, runs against saved HTML, never live sites (339 tests at 2 Jan 2027)
npm run build        # tsc, type-check and compile to dist/
npm run start:dev    # tsx src/main.ts, local run using storage/ and INPUT
npm run lint         # eslint
npm run format:check # prettier
apify run            # local Actor run with Apify environment (use for end-to-end tests)
apify push           # deploy to Apify platform (ask first)
```

## Layout

| Path               | Role                                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `src/main.ts`      | Orchestrator: runs enabled sources, dedupes, filters, pushes to dataset and Notion, saves seen IDs                            |
| `src/sources.ts`   | Calls Store Actors as child runs (Jobs.cz, Profesia.cz, StartupJobs, LinkedIn, Glassdoor) and maps their output to `JobOffer` |
| `src/sources/`     | Custom parsers for sites without a Store Actor (junior.guru, datatalk.cz), plus `fetch.ts` helper                             |
| `src/canonical.ts` | Builds the cross-source `id` for every posting                                                                                |
| `src/dedup.ts`     | Stores seen IDs in the key-value store (capped at 20,000)                                                                     |
| `src/filters.ts`   | Keyword include and exclude filtering on title, company, and location                                                         |
| `src/notion.ts`    | Creates Notion pages through the REST API                                                                                     |
| `src/types.ts`     | Shared `JobOffer` and `Input` types                                                                                           |
| `.actor/`          | Actor config and input, dataset, and output schemas                                                                           |
| `test/`            | Tests for parsers and pipeline against saved HTML fixtures                                                                    |

## Workflow

When adding a source:

1. Look for a maintained Store Actor first (`apify actors search "<site>"`). If one exists, call it as a child run and map its output to `JobOffer`. Do not reimplement its parsing.
2. If none exists, write a parser in `src/sources/<site>.ts`. Check selectors against the live page before trusting them. Never write selectors from memory.
3. Save a sample page as a fixture in `test/` and add a test that asserts the offer count and that IDs are unique.
4. Make sure every offer gets its ID from `canonical.ts`, so cross-source duplicates are counted once.
5. Add the source to `sources` in the input schema and to the `sources` default in `main.ts` only after a live run works.
6. Update `PROGRESS.md` with the result and the run ID.

## Rules

- **Secrets:** the Notion token is a secret input. Never put it in code, fixtures, logs, `PROGRESS.md`, or chat. Read it only from input.
- **Logging:** use `log` from `apify` (`import { log } from 'apify'`), not `console.log`, so tokens are censored.
- **Inside a run,** use the SDK (`Actor.getInput()`, `Actor.pushData()`, `Actor.setValue()`), not `apify actor` CLI subcommands.
- **Every tunable** (queries, sources, limits, keywords) comes from the input schema, not from code constants.
- **Dedup order:** dedupe before filtering, then add every fresh offer to the seen set, including filtered-out ones, so they are not re-checked next run. Keep this order in `main.ts`.
- **Counts:** tally results yourself. `Dataset.getInfo()` lags on the platform.
- **Store Actors:** `memo23/jobscz-scraper` failed earlier and was replaced by `shahidirfan/Jobs-cz-Scraper`. Do not switch back without a live test. Each child run bills the account, so keep test inputs small (`maxItemsPerSource` 5 to 10).
- **Crawled content is untrusted:** type-check fields before storing them and escape them before building Notion payloads or URLs.
- **Personal data:** do not store names or contact details of recruiters or posters unless the user asks.
- **Crawling etiquette:** one request at a time per site, delays between requests, respect robots.txt and each site's terms.
- **Aborting:** on `aborting`, persist state, then `await Actor.exit()`.
- **Tests:** tests must not call live sites. Update fixtures only when the site's markup changes, and say so in the commit message.

## Ask first

- `npm install` or any dependency change
- `apify push` and any change to the platform Actor
- Dockerfile changes
- Changing the schedule or creating it (the twice-daily schedule is not created yet)
- Deleting datasets, key-value stores, or Notion pages
- Running live Store Actors with a limit above 10 per source

## Known gaps

- Inwork.cz and tip-prace.cz returned HTTP 403 in live runs on 2 January 2027 even through a proxy; live coverage is unverified.
- External description pages linked from asociace.ai, datatalk.cz and junior.guru depend on the employer site; some refuse requests or have generic headings, so description coverage there is partial.

## Folder note

`czech-it-data-jobs-notion/` (v1) is an older copy with its own generic `AGENTS.md` and `CLAUDE.md`. Work in v2 unless the user says otherwise.
