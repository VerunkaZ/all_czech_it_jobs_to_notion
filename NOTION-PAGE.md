# Apify: Czech IT and data job collector

This public source snapshot is based on Apify build 0.1.92. Inwork and Profesia.sk are tracked in the source inventory for future access changes, but are not part of this snapshot's default run. No new automated adapter for Profesia.sk is included. The existing Profesia.cz integration and the legacy Inwork files are unchanged.

## 20 December 2026: public checkpoint

Cocuma and Jobstack descriptions were verified against captured public HTML in the Apify source (4,487 and 1,361 characters). The resolver also keeps offer descriptions out of the parent Apify dataset. Pages that require JavaScript rendering are not yet supported; there is no end-to-end live Notion verification for this snapshot.

## Historical status (10 Dec 2026)

- Goal: collect Czech IT and data job offers twice a day into a Notion database.
- Working live: Jobs.cz (Store Actor shahidirfan/Jobs-cz-Scraper), Profesia.cz (Store Actor unfenced-group/profesia-cz-scraper), junior.guru and datatalk.cz (custom parsers). Both custom parsers are active in the default sources.
- Not yet working: join.titans.eu. Parser is in place, but no open project has been returned by a live run.
- Not yet done: the twice-daily schedule. It should stay off until the project is ready.
- Not started: the remaining portals listed in sources-list.md.

## Design

- Reuse Store Actors for Jobs.cz and Profesia.cz instead of writing our own scrapers.
- Write our own parsers for sites with no Czech Store Actor (datatalk.cz, junior.guru, titans.cz, join.titans.eu).
- One shared pipeline: build sources, normalize to one JobOffer shape, dedup, filter by keywords, store, push to Notion.
- The Notion token is a secret and is never pasted into chat. The code reads NOTION_TOKEN from the environment.

## Pipeline steps

1. Build sources: one Jobs.cz search per query, one Profesia run per query, and one fetch each of datatalk.cz, junior.guru, and the Titans listings.
2. Normalize each item to JobOffer (id, source, title, company, location, salary, url, query, scrapedAt).
3. Dedup against SEEN_JOB_IDS in the Actor key-value store (capped at 20,000 ids). Only offers written to Notion are stored, so offers rejected by filters or failed in the Notion push are checked again next run.
4. Filter with include and exclude keywords on the title. Only the Data and BI group is on by default.
5. Store the results in the dataset and push new offers to Notion. Notion requests are spaced about 350 ms apart and retried on 429 responses (up to 5 attempts).

## Files

- src/main.ts: orchestrator and pipeline
- src/sources.ts: Jobs.cz and Profesia.cz runners
- src/sources/datatalk.ts, src/sources/junior-guru.ts, src/sources/junior-guru-run.ts, src/sources/titans.ts, src/sources/fetch.ts: custom sources
- src/canonical.ts: canonical id per posting
- src/dedup.ts, src/filters.ts, src/notion.ts, src/types.ts
- .actor/: actor.json, input_schema.json, dataset_schema.json, output_schema.json
- README.md, sources-list.md, PROGRESS.md, DOCUMENTATION.md

## Notion setup

1. Create an integration at notion.so/my-integrations and copy the secret token.
2. Create a database with the properties: Name (title), Company, Location, Salary, Source, URL, Query, Scraped.
3. Share the database with the integration (Share menu).
4. Copy the database ID from its URL. The code reads it from the environment variable notion_database_id; the notionDatabaseId input is a fallback. Store the token as the secret environment variable NOTION_TOKEN.

## Open items

- Find an open join.titans.eu project to confirm that parser end to end.
- Check whether the Titans pagination cap (now pages 1 to 8) should go higher, since it changes run time and cost. join.titans.eu lists 120+ pages, so its coverage is partial.
- Add the twice-daily schedule after a successful end-to-end run.
- Work through the remaining portals.
