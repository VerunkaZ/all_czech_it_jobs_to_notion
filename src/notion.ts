import { log } from 'apify';
import type { JobOffer } from './types.js';
import { buildDescriptionToggle } from './description.js';

// Notion REST API. Pinned version header is required.
const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';

// Notion allows about 3 requests per second per integration.
const MIN_INTERVAL_MS = 350;
// Total attempts for one request when Notion answers 429 (rate limited).
const MAX_ATTEMPTS = 5;

let lastRequestAt = 0;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Calls the Notion API with spacing between requests and retries on 429.
 * Uses the Retry-After header when Notion sends one, otherwise backs off exponentially.
 */
async function notionRequest(url: string, method: string, token: string, body: unknown): Promise<Response> {
    const init = {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            'Notion-Version': NOTION_VERSION,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
    };

    for (let attempt = 1; ; attempt++) {
        const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
        if (wait > 0) await sleep(wait);
        lastRequestAt = Date.now();

        const res = await fetch(url, init);
        if (res.status !== 429 || attempt >= MAX_ATTEMPTS) return res;

        const retryAfter = Number(res.headers.get('retry-after'));
        const delayMs = retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt;
        log.warning(`Notion rate limit hit; retrying in ${delayMs} ms (attempt ${attempt} of ${MAX_ATTEMPTS}).`);
        await sleep(delayMs);
    }
}

/**
 * Creates one page per job offer in the given Notion database.
 * Returns the offers that were written, so the caller marks only those as seen.
 *
 * The database must have these properties (names are case-sensitive):
 *   Name (title), Company (rich text), Location (rich text), Salary (rich text),
 *   Source (rich text), URL (url), Query (rich text), Scraped (date)
 *
 * The integration must be shared with the database in Notion
 * (database "..." menu > Connections > add your integration).
 */
export async function pushToNotion(
    offers: JobOffer[],
    token: string,
    databaseId: string,
): Promise<{ created: number; failed: number; written: JobOffer[] }> {
    const written: JobOffer[] = [];
    let failed = 0;

    for (const offer of offers) {
        const description = buildDescriptionToggle(offer);
        const body = {
            parent: { database_id: databaseId },
            properties: {
                Name: { title: [{ text: { content: offer.title.slice(0, 2000) } }] },
                Company: richText(offer.company),
                Location: richText(offer.location),
                Salary: richText(offer.salary),
                Source: richText(offer.source),
                URL: { url: offer.url },
                Query: richText(offer.query),
                Scraped: { date: { start: offer.scrapedAt } },
            },
            ...(description ? { children: [description] } : {}),
        };

        try {
            const res = await notionRequest(`${NOTION_API}/pages`, 'POST', token, body);
            if (!res.ok) {
                failed++;
                log.warning(`Notion rejected "${offer.title}": ${res.status} ${await res.text()}`);
                continue;
            }
            written.push(offer);
            if (description) await attachJobDescriptionLink(token, res, offer);
        } catch (error) {
            failed++;
            const message = error instanceof Error ? error.message : String(error);
            log.warning(`Notion could not write "${offer.title}" from ${offer.source}: ${message}`);
        }
    }

    return { created: written.length, failed, written };
}

/**
 * Sets the Job Description property of the page just created to an internal Notion link.
 * Uses the page ID returned by Notion, so no page is created again on retry.
 * Retries once on a server error. A failure leaves the card in place without the link.
 */
async function attachJobDescriptionLink(token: string, created: Response, offer: JobOffer): Promise<void> {
    let pageId: string | undefined;
    try {
        pageId = ((await created.json()) as { id?: string }).id;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.warning(`Job Description link not set for "${offer.title}": ${message}`);
        return;
    }
    if (!pageId) {
        log.warning(`Job Description link not set for "${offer.title}": page ID missing from create response.`);
        return;
    }
    const link = `https://www.notion.so/${pageId.replace(/-/g, '')}`;
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const res = await notionRequest(`${NOTION_API}/pages/${pageId}`, 'PATCH', token, {
                properties: { 'Job Description': { url: link } },
            });
            if (res.ok) return;
            if (res.status < 500 || attempt === 2) {
                log.warning(`Job Description link not set for "${offer.title}": HTTP ${res.status}.`);
                return;
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            log.warning(`Job Description link not set for "${offer.title}": ${message}`);
            return;
        }
    }
}

/**
 * Reads every URL already stored in the Notion database, following pagination.
 * Used before scraping so offers already in Notion are skipped.
 * Throws on any API error, so the run stops instead of pushing duplicates.
 */
export async function loadExistingUrls(token: string, databaseId: string): Promise<Set<string>> {
    const urls = new Set<string>();
    let cursor: string | undefined;

    do {
        const res = await notionRequest(
            `${NOTION_API}/databases/${databaseId}/query`,
            'POST',
            token,
            { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) },
        );
        if (!res.ok) {
            throw new Error(`Notion database query failed: ${res.status} ${await res.text()}`);
        }
        const data = (await res.json()) as {
            results: Array<{ properties?: { URL?: { url?: string | null } } }>;
            has_more: boolean;
            next_cursor: string | null;
        };
        for (const page of data.results) {
            const url = page.properties?.URL?.url;
            if (url) urls.add(url);
        }
        cursor = data.has_more && data.next_cursor ? data.next_cursor : undefined;
    } while (cursor);

    return urls;
}

function richText(value: string | null) {
    return { rich_text: value ? [{ text: { content: value.slice(0, 2000) } }] : [] };
}