# Notion setup: Czech IT and Data job collector

The Actor creates one database page per matching new offer. This guide describes the current repository mapping, not a verification of any particular live Notion workspace.

## Configure the database

1. Create a Notion integration via [My integrations](https://www.notion.so/my-integrations).
2. Connect the integration to the target database, with permission to read and insert pages (and update pages if the description shortcut is needed).
3. Create the following properties. Names and types must match:

| Property | Type | Purpose |
|---|---|---|
| Name | Title | Offer title; opens the individual offer page |
| Company | Text | Employer |
| Location | Text | Reported location |
| Salary | Text | Reported salary, if available |
| Source | Text | Source name as rich text, not a select |
| URL | URL | Original offer link |
| Query | Text | Source query |
| Scraped | Date | Capture timestamp |
| Job Description | URL (optional) | Shortcut to that same Notion page when a description was written |

4. Copy the database ID from its URL. Set the secret environment variable `NOTION_TOKEN` in Apify; set `notion_database_id` in the environment or supply the fallback `notionDatabaseId` input. Do not copy the token into code, input JSON, screenshots or chat.

## Review offers without expanding table rows

Open the individual page from the **Name** cell (hover and choose **Open**). When a usable description is found, the page body contains a collapsed **Job Description** toggle with the text, original URL and capture time. The table properties are separate from the page body. You can hide the optional Job Description URL shortcut from a database view without deleting it. The Actor currently still attempts to populate that shortcut; removing the mapping would require a separate code change.

Application statuses and other manually maintained workflow properties are not set by the Actor. They can be used independently of the fields listed above.

Description text is split into rich-text segments within Notion's limits (at most 2,000 UTF-16 code units per segment and 100 child blocks including the URL and capture time). If the payload is not eligible or exceeds the supported limit, the page is created without the description toggle. The Actor does not backfill descriptions on existing pages.

## What happens on failure

- The Actor first reads existing URL properties with pagination. If that read fails, it stops rather than risk writing duplicates.
- A missing token/database ID skips Notion writes. An Indeed export previews by default unless Notion writes are explicitly enabled.
- New page creation is attempted independently for each matching offer. A rejected page does not prevent later pages from being attempted.
- The optional shortcut is added in a separate request after page creation. A failed shortcut request leaves the page and its description intact; it does not create another page.
- Existing cards, comments and user-managed statuses are not updated by this path.

The parent dataset receives metadata only. External child Actor storage is separate and is not purged by this integration.

## Historical checkpoint and screenshot

![Historical Notion table screenshot from November 2026](docs/notion%20IT%20jobs.png)

This screenshot shows the previous layout, including the older Source presentation. It is an illustration of the project's early workflow, not a current database-schema example.

On 20 December 2026, captured HTML tests recovered 4,487 characters from Cocuma and 1,361 from Jobstack. These were local extraction checks, not live coverage across all sources. See [the progress log](PROGRESS.md) for dates and test status and [technical documentation](DOCUMENTATION.md) for the full engineering history.
