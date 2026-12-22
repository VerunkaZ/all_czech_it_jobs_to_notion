# Notion setup: Czech IT and Data job collector

The Actor creates one database page per matching new offer. This guide describes the current repository mapping, not a verification of any particular live Notion workspace.

## Configure the database

1. Create a Notion integration via [My integrations](https://www.notion.so/my-integrations).
2. Connect the integration to the target database, with permission to read and insert pages and update blocks for description recovery.
3. Create the following properties. Names and types must match:

| Property | Type           | Purpose                                       |
| -------- | -------------- | --------------------------------------------- |
| Name     | Title          | Offer title; opens the individual offer page  |
| Company  | Text           | Employer                                      |
| Location | Text           | Reported location                             |
| Salary   | Text           | Reported salary, if available                 |
| Source   | Select or Text | Source name; the Actor uses the detected type |
| URL      | URL            | Original offer link                           |
| Query    | Text           | Source query                                  |
| Scraped  | Date           | Capture timestamp                             |

The Actor supports the existing Select property as well as databases configured with Text (rich text). It reads the property type before collection and uses the corresponding page-write payload. It does not change the database schema through a schema-update request.

4. Copy the database ID from its URL. Set the secret environment variable `NOTION_TOKEN` in Apify; set `notion_database_id` in the environment or supply the fallback `notionDatabaseId` input. Do not copy the token into code, input JSON, screenshots or chat.

## Review offers without expanding table rows

Open the individual page from the **Name** cell (hover and choose **Open**). The body contains a collapsed **Job Description** toggle with the verified text followed by the original URL. A genuine excerpt is labelled **Incomplete job description**. Table properties are separate; no description shortcut or capture timestamp is written into the body.

Application statuses and other manually maintained workflow properties are not set by the Actor.

Description text is split into segments of at most 2,000 UTF-16 code units, with batches bounded to 100 child blocks and below 500 KB. The Actor reads the written blocks back before marking the description complete. When text is absent, it does not create an empty page. Incomplete and missing items remain in a named metadata-only Apify key-value store for the target database. Later runs retry them within the selected sources, filters and per-source retry limit. A complete description replaces only an unchanged Actor-generated partial block after verified readback; existing notes and properties are preserved. The optional `descriptionBackfill` setting also enables repairs to older, uniquely matched empty pages encountered during collection.

## What happens on failure

- Before collection, the Actor verifies the required readable property types and reads existing URL properties with pagination. A failed or incomplete read stops the run rather than risk writing duplicates. Schema readability does not prove write rights.
- A missing token/database ID skips Notion writes. An Indeed export previews by default unless Notion writes are explicitly enabled.
- New page creation is attempted independently for each matching offer within the global processing budget. Requests time out; only explicit rate-limit rejection permits retrying a write. Read-only operations can retry transient errors. A rejected page does not prevent later pages from being attempted.
- Failed or uncertain description writes remain pending. Multiple conflicting description blocks and manually changed content require review rather than blind replacement.
- Existing comments, manual notes and user-managed statuses remain untouched. Verified employer-detail URL aliases are reused across runs only while the original matching page still exists; deleting that page does not permanently blacklist the vacancy.

The parent dataset receives metadata only. External child Actor storage is separate and is not purged by this integration.

## Historical checkpoint and screenshot

![Historical Notion table screenshot from November 2026](docs/notion%20IT%20jobs.png)

This screenshot shows the previous layout, including the older Source presentation. It is an illustration of the project's early workflow, not a current database-schema example.

On 20 December 2026, captured HTML tests recovered 4,487 characters from Cocuma and 1,361 from Jobstack. These were local extraction checks, not live coverage across all sources. See [the progress log](PROGRESS.md) for dates and test status and [technical documentation](DOCUMENTATION.md) for the full engineering history.
