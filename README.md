# Czech IT & Data jobs to Notion

An Apify Actor that collects Czech IT and data vacancies, filters them, and adds new matches to a Notion database.

![Notion IT jobs](docs/notion%20IT%20jobs.png)

[Source inventory](sources-list.md) · [Technical documentation](DOCUMENTATION.md) · [Release history](PROGRESS.md)

## Sources and filters

The maintained Apify configuration uses **19 live sources** (15 in-house parsers, one Jooble API adapter and three Apify Store Actors). The shipped input schema starts new users with **eight selected entries**: Jobs.cz, Profesia.cz, junior.guru, DataTalk, Titans, the Titans alias, StartupJobs and Jobsik. The two Titans entries dispatch one runner. Add other supported entries to `sources` as needed.

- **Cities are optional.** An empty `cities` list does not filter locations. Select one or more cities. Praha and Prague match Prague districts and cadastral areas (e.g. Karlín, Smíchov, Dolní Měcholupy and Stodůlky), plus common aliases. An explicit non-Prague location does not pass the Prague filter merely because it mentions home office. Unknown locations and standalone remote listings are kept.
- **Titles must match an enabled keyword group or `customKeywords`.** Data and BI is enabled by default. Titles matching `excludeKeywords` are dropped.
- **`maxItemsPerSource`** defaults to 5. The Actor deduplicates results from each parser by ID before enforcing the per-source cap. It also checks earlier successful writes and URLs already in Notion.
- **Asociace AI** reads structured and explicitly stated employer data on matching details when available. It does not infer a firm solely from a domain.
- **CoolJobs** reads the location from a matching job detail where available; CoolJobs itself is not labeled as the employer of a confidential listing.

## Indeed: file import only

Indeed is not a live source. Supply an authorized Czech export in `indeedExport` to run a standalone import preview. Each item must have `countryCode: "CZ"`, `title` and an Indeed job `url`; `company`, `location` and `salary` are optional. The usual city, keyword, deduplication and limit rules apply. This mode does not dispatch regular sources or fetch from Indeed. By default it saves matching rows to the run dataset and does not write to Notion or mark IDs as seen. Enable `indeedExportWriteToNotion` explicitly to allow Notion writes.

## Set up Notion

1. Create a Notion integration and share the target database with it.
2. Use these database properties: **Name** (title), **Company**, **Location**, **Salary**, **Source**, **Query** (text), **URL** (url), and **Scraped** (date).
3. In Apify set `NOTION_TOKEN` as a secret environment variable. Set `notion_database_id` as an environment variable or use the `notionDatabaseId` input; the environment variable takes priority. Do not put credentials in the repository or input JSON.
4. Start with a low limit and inspect the dataset and `NOTION_SYNC` log. Without both Notion settings, matching rows can still reach the dataset, but are not written to Notion.
5. The optional Jooble adapter needs `JOOBLE_API_KEY` as a secret environment variable.

For local checks: `npm install`, `npm run build`, and `npm test`. Local tests and a successful build do not prove a live source or its downstream Notion write.

## Verified release status

- Build **0.1.70**: 19 sources in one live run, with Prague selected and a cap of 15 offers retained per source. After filtering and deduplication, 2 new pages were written to Notion and verified; no failed writes. This is not a guarantee of results from every site. The cap applies to offers retained by this Actor, not necessarily to requests or results fetched by upstream Store Actors.
- Build **0.1.73**: compiled successfully, not run live. Includes the explicit-employer text fallback for Asociace AI and the Indeed file import. The employer fallback has not been verified in a subsequent live run. CoolJobs detail extraction is implemented and existing cards were backfilled where verified, but a new CoolJobs location write was not demonstrated by the full live run.
- Inwork and Tip-práce are not used in the regular live configuration. Contractors.cz and Glassdoor are candidates only. Indeed is not a live collector. No new schedule, integration or public Actor release was enabled.
