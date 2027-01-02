# Notion setup: Czech IT and Data job collector

The Actor creates one database page per matching new offer. This guide describes the current repository mapping, not a verification of any particular live Notion workspace.

## Configure the database

1. Create a Notion integration via [My integrations](https://www.notion.so/my-integrations).
2. Connect the integration to the target database, with permission to read and insert pages and append blocks.
3. Create the following properties. Names and types must match:

| Property        | Type           | Purpose                                      |
| --------------- | -------------- | -------------------------------------------- |
| Name            | Title          | Offer title; opens the individual offer page |
| Company         | Text           | Employer                                     |
| Location        | Text           | Reported location                            |
| Salary          | Text           | Reported salary, if available                |
| Source          | Select         | Existing option matching the source ID       |
| URL             | URL            | Original offer link                          |
| Query           | Text           | Source query                                 |
| Scraped         | Date           | Capture timestamp                            |
| Job Description | URL (optional) | Existing shortcut, left untouched            |

Before collection, the Actor checks the types of the eight properties above and the `Source` Select options needed for this run. Both Titans selections use `titans.cz`. A manual import with writes enabled requires `indeed.com`. A missing option, a type mismatch or an unsuccessful schema read stops a write-enabled run before source requests. The Actor never changes the database schema or application statuses.

4. Copy the database ID from its URL. Set the secret environment variable `NOTION_TOKEN` in Apify; set `notion_database_id` in the environment or supply the fallback `notionDatabaseId` input. Do not copy the token into code, input JSON, screenshots or chat.

## Review offers without expanding table rows

Open the page from **Name**. When the Actor has accepted text, the **Job Description** toggle contains the text and a final link to the original offer. The **URL** property remains available even without a toggle. **Scraped** records the capture time.

- Jobs.cz requests details from its child Actor. A missing description can trigger a permitted detail lookup.
- LinkedIn relies on the child dataset alone. A missing, HTML-only or rejected description can leave the page body empty. Backfill still requires the listing to appear again with usable text.
- Glassdoor descriptions come from the child Actor's HTML `description` field, converted to plain text; no Glassdoor detail page is fetched.
- HitPrace descriptions are fetched from its public detail pages (enabled by the operator on 2 January 2027). External description pages linked from Asociace AI, DataTalk and junior.guru are retried once through the datacenter proxy when that source is listed in `proxySources`.
- Jobstack supplies **Company** and **Location** from the listing card. Blank values mean the parser could not identify the field. The Prague filter allows unknown locations. Description backfill leaves both properties unchanged.

Application statuses and other manually maintained workflow properties are not set by the Actor. They can be used independently of the fields listed above.

Descriptions use segments of at most 2,000 UTF-16 units. A short description is included in the create request. Larger descriptions are appended to one toggle in batches and verified against all returned paragraphs and the original link. A missing or unverified description leaves the card with its URL. Optional backfill requires a unique URL and an empty body.

## What happens on failure

- The Actor reads existing URLs before collecting offers. Each Notion request has a 30-second timeout. On transient failures it retries a database query or block read up to twice. If the URL lookup still fails, collection stops to avoid duplicate cards. A timeout or server error never triggers a second create or append.
- A missing token/database ID skips Notion writes. An Indeed export previews by default unless Notion writes are explicitly enabled.
- New page creation is attempted independently for each matching offer. A rejected page does not prevent later pages from being attempted.
- Backfill requires a confirmed empty block list. If the end of the list cannot be verified, the Actor leaves the card unchanged and reports the inconsistent pagination for review.
- A failed or unverified batch produces a review warning. Inspect that page before any manual repair. The Actor does not replay an ambiguous write or save an extra recovery record.
- A page can be created with metadata but no description. There is no explicit pending marker, and normal runs skip its existing URL; use opt-in backfill to retry a uniquely matched empty page.
- Existing cards, comments and user-managed statuses are not updated by this path.

The parent dataset receives metadata only. External child Actor storage is separate and is not purged by this integration.

## Historical checkpoint and screenshot

![Historical Notion table screenshot from November 2026](docs/notion%20IT%20jobs.png)

This screenshot shows the previous layout, including the older Source presentation. It is an illustration of the project's early workflow, not a current database-schema example.

On 20 December 2026, captured HTML tests recovered 4,487 characters from Cocuma and 1,361 from Jobstack. These were local extraction checks, not live coverage across all sources. See [the progress log](PROGRESS.md) for dates and test status and [technical documentation](DOCUMENTATION.md) for the full engineering history.
