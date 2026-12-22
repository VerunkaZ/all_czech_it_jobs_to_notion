import { log } from 'apify';
import type { JobOffer } from './types.js';
import { canonicalId } from './canonical.js';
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
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    };

    for (let attempt = 1; ; attempt++) {
        const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
        if (wait > 0) await sleep(wait);
        lastRequestAt = Date.now();

        const res = await fetch(url, init);
        if (res.status !== 429 || attempt >= MAX_ATTEMPTS) return res;

        const retryAfter = Number(res.headers.get('retry-after'));
        const delayMs = retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt;
        log.warning(
            `Notion rate limit hit; retrying in ${delayMs} ms (attempt ${attempt} of ${MAX_ATTEMPTS}).`,
        );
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
        } catch (error) {
            failed++;
            const message = error instanceof Error ? error.message : String(error);
            log.warning(`Notion could not write "${offer.title}" from ${offer.source}: ${message}`);
        }
    }

    return { created: written.length, failed, written };
}

/** Backfill only an empty existing page, never change its properties or manual content. */
export async function backfillDescription(
    offer: JobOffer,
    pageId: string,
    token: string,
): Promise<'written' | 'missing' | 'nonempty' | 'generated-only-review' | 'failed'> {
    const description = buildDescriptionToggle(offer);
    if (!description) return 'missing';
    // Real Notion page IDs are UUIDs; do not allow arbitrary path construction.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pageId)) return 'failed';
    const endpoint = `${NOTION_API}/blocks/${pageId}/children`;
    try {
        const initial = await notionRequest(endpoint + '?page_size=100', 'GET', token, undefined);
        if (!initial.ok) return 'failed';
        const data = (await initial.json()) as { results?: unknown[]; has_more?: boolean };
        if (!Array.isArray(data.results)) return 'failed';
        if (data.results.length || data.has_more) {
            // Legacy generated-only placeholders must be reviewed separately. Never archive or replace a block here.
            const old = data.results as any[];
            const strings = (b: any) =>
                b.paragraph?.rich_text?.map((t: any) => t.text?.content ?? '').join('') ?? '';
            if (
                !data.has_more &&
                old.length > 0 &&
                old.every(
                    (b) =>
                        b.type === 'paragraph' &&
                        (strings(b) === 'Original URL: ' + offer.url ||
                            /^Captured: \d{4}-\d{2}-\d{2}T[0-9:.]+Z$/.test(strings(b))),
                )
            )
                return 'generated-only-review';
            return 'nonempty';
        }
        const response = await notionRequest(endpoint, 'PATCH', token, { children: [description] });
        if (!response.ok) return 'failed';
        const appended = (await response.json()) as { results?: { id?: string; type?: string }[] };
        const block = appended.results?.[0];
        if (block?.type !== 'toggle' || !block.id || !/^[0-9a-f-]{36}$/i.test(block.id)) return 'failed';
        const readback = await notionRequest(
            `${NOTION_API}/blocks/${block.id}/children?page_size=100`,
            'GET',
            token,
            undefined,
        );
        if (!readback.ok) return 'failed';
        const actual = (await readback.json()) as { results?: any[]; has_more?: boolean };
        const expected = (description.toggle as { children: any[] }).children;
        const text = (b: any) =>
            b.paragraph?.rich_text?.map((t: any) => ({
                content: t.text?.content,
                link: t.text?.link?.url ?? null,
            }));
        if (
            actual.has_more ||
            !Array.isArray(actual.results) ||
            JSON.stringify(actual.results.map(text)) !== JSON.stringify(expected.map(text))
        )
            return 'failed';
        return 'written';
    } catch {
        return 'failed';
    }
}

/**
 * Reads every URL already stored in the Notion database, following pagination.
 * Used before scraping so offers already in Notion are skipped.
 * Throws on any API error, so the run stops instead of pushing duplicates.
 */
export async function loadExistingPages(token: string, databaseId: string): Promise<Map<string, string[]>> {
    const urls = new Map<string, string[]>();
    let cursor: string | undefined;

    do {
        const res = await notionRequest(`${NOTION_API}/databases/${databaseId}/query`, 'POST', token, {
            page_size: 100,
            ...(cursor ? { start_cursor: cursor } : {}),
        });
        if (!res.ok) {
            throw new Error(`Notion database query failed: ${res.status} ${await res.text()}`);
        }
        const data = (await res.json()) as {
            results: Array<{ id?: string; properties?: { URL?: { url?: string | null } } }>;
            has_more: boolean;
            next_cursor: string | null;
        };
        for (const page of data.results) {
            const url = page.properties?.URL?.url;
            if (url && !page.id) throw new Error('Notion query returned an offer URL without its page ID.');
            if (url && page.id) {
                const key = canonicalId(url);
                urls.set(key, [...new Set([...(urls.get(key) ?? []), page.id])]);
            }
        }
        cursor = data.has_more && data.next_cursor ? data.next_cursor : undefined;
    } while (cursor);

    return urls;
}

export async function loadExistingUrls(token: string, databaseId: string): Promise<Set<string>> {
    return new Set((await loadExistingPages(token, databaseId)).keys());
}

function richText(value: string | null) {
    return { rich_text: value ? [{ text: { content: value.slice(0, 2000) } }] : [] };
}
