import { failureReason } from './source-work.js';
import { log } from 'apify';
import type { JobOffer } from './types.js';
import { canonicalId } from './canonical.js';
import { buildDescriptionToggle, NOTION_CHILD_LIMIT } from './description.js';

// Notion REST API. Pinned version header is required.
const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';

// Notion allows about 3 requests per second per integration.
const MIN_INTERVAL_MS = 350;
// Total attempts for one request when Notion answers 429 (rate limited).
const MAX_ATTEMPTS = 5;

let lastRequestAt = 0;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Database queries use POST but are read-only. Never replay a write after an uncertain result.
async function notionRequest(
    url: string, method: 'GET' | 'POST' | 'PATCH', token: string, body: unknown, parseBody = true,
) {
    const read = method === 'GET' || (method === 'POST' && url.endsWith('/query'));
    let readRetries = 0;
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

        const canRetryRead = read && readRetries < 2 && attempt < MAX_ATTEMPTS;
        let res: Response;
        try {
            res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
            if (res.ok) {
                const data: unknown = parseBody ? await res.json() : undefined;
                return { ok: true, status: res.status, data };
            }
        } catch (error) {
            // A connection can fail while reading the body. Invalid JSON is not a transport failure.
            if (!canRetryRead || !(error instanceof TypeError ||
                (error instanceof Error && error.name === 'TimeoutError'))) throw error;
            readRetries++;
            continue;
        }
        if (canRetryRead && [500, 502, 503, 504].includes(res.status)) {
            readRetries++;
            await res.body?.cancel().catch(() => undefined);
            continue;
        }
        if (res.status !== 429 || attempt >= MAX_ATTEMPTS) {
            return { ok: false, status: res.status, data: undefined };
        }

        const retryAfter = Number(res.headers.get('retry-after'));
        const delayMs = retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt;
        log.warning(`Notion rate limit hit; retrying in ${delayMs} ms (attempt ${attempt} of ${MAX_ATTEMPTS}).`);
        await sleep(delayMs);
    }
}

type Description = NonNullable<ReturnType<typeof buildDescriptionToggle>>;
type TextBlock = { type?: string; paragraph?: { rich_text?: { text?: { content?: string; link?: { url?: string } } }[] } };
const NOTION_PAYLOAD_BYTES = 500_000;
const blockId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fits(body: unknown): boolean {
    return Buffer.byteLength(JSON.stringify(body)) <= NOTION_PAYLOAD_BYTES;
}

function paragraphContent(block: TextBlock) {
    return block.paragraph?.rich_text?.map(({ text }) => [text?.content, text?.link?.url ?? null]);
}

// A short or empty page is not proof that the list is complete.
function nextCursor(data: { results?: unknown; has_more?: unknown; next_cursor?: unknown }, seen?: Set<string>) {
    if (Array.isArray(data?.results)) {
        const next = data.next_cursor;
        if (data.has_more === false && next == null) return undefined;
        if (data.has_more === true && typeof next === 'string' && next.trim() && !seen?.has(next)) {
            seen?.add(next);
            return next;
        }
    }
    throw new Error('Invalid Notion database pagination');
}

/** Append only to the toggle returned by this write. Never replay an ambiguous append. */
async function appendAndVerify(pageId: string, description: Description, token: string): Promise<boolean> {
    if (!blockId.test(pageId)) return false;
    const expected = description.toggle.children;
    let toggleId: string | undefined;
    let offset = 0;
    while (offset < expected.length) {
        const batch = expected.slice(offset, offset + NOTION_CHILD_LIMIT);
        const body = toggleId ? { children: batch } : {
            children: [{ ...description, toggle: { ...description.toggle, children: batch } }],
        };
        // Non-ASCII text and JSON escaping can exceed the byte limit before the block limit.
        while (batch.length && !fits(body)) batch.splice(Math.floor(batch.length / 2));
        if (!batch.length) return false;
        const response = await notionRequest(`${NOTION_API}/blocks/${toggleId ?? pageId}/children`, 'PATCH', token, body);
        if (!response.ok) return false;
        const data = response.data as { results?: { id?: string; type?: string }[] };
        if (!toggleId) {
            const block = data.results?.[0];
            if (block?.type !== 'toggle' || !block.id || !blockId.test(block.id)) return false;
            toggleId = block.id;
        }
        offset += batch.length;
    }

    const cursors = new Set<string>();
    let cursor: string | undefined;
    let checked = 0;
    for (;;) {
        const params = new URLSearchParams({ page_size: '100' });
        if (cursor) params.set('start_cursor', cursor);
        const read = await notionRequest(`${NOTION_API}/blocks/${toggleId}/children?${params}`, 'GET', token, undefined);
        if (!read.ok) return false;
        const data = read.data as { results?: TextBlock[]; has_more?: boolean; next_cursor?: string };
        cursor = nextCursor(data, cursors);
        if (!data.results?.length) return false;
        for (const block of data.results) {
            const original = expected[checked++];
            if (!original || block.type !== 'paragraph' ||
                JSON.stringify(paragraphContent(block)) !== JSON.stringify(paragraphContent(original))) return false;
        }
        if (!cursor) return checked === expected.length;
        if (checked >= expected.length) return false;
    }
}

/**
 * Creates one page per job offer in the given Notion database.
 * Returns the offers that were written, so the caller marks only those as seen.
 *
 * The database must have these properties (names are case-sensitive):
 *   Name (title), Company (rich text), Location (rich text), Salary (rich text),
 *   Source (select), URL (url), Query (rich text), Scraped (date)
 *
 * The integration must be shared with the database in Notion
 * (database "..." menu > Connections > add your integration).
 */
export async function pushToNotion(
    offers: JobOffer[],
    token: string,
    databaseId: string,
    recordWrite?: (source: JobOffer['source'], elapsedMs: number) => void,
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
                Source: { select: { name: offer.source } },
                URL: { url: offer.url },
                Query: richText(offer.query),
                Scraped: { date: { start: offer.scrapedAt } },
            },
        };
        const inline = description && description.toggle.children.length <= NOTION_CHILD_LIMIT
            ? { ...body, children: [description] } : null;
        const request = inline && fits(inline) ? inline : body;
        let createdId: string | undefined;
        const started = performance.now();
        try {
            const needsAppend = !!description && request === body;
            const res = await notionRequest(`${NOTION_API}/pages`, 'POST', token, request, needsAppend);
            if (!res.ok) {
                failed++;
                log.warning(`Notion rejected a page from ${offer.source}: HTTP ${res.status}`);
                continue;
            }
            if (needsAppend) {
                createdId = (res.data as { id?: string }).id;
                if (!createdId || !await appendAndVerify(createdId, description, token)) {
                    throw new Error('Unconfirmed description');
                }
            }
            written.push(offer);

        } catch (error) {
            failed++;
            if (description && request === body) {
                log.warning(`Notion description needs review for ${offer.source}, page ${createdId ?? 'unknown'}.`);
            } else {
                log.warning(`Notion could not confirm a page from ${offer.source}: ${failureReason(error)}. Check before retrying.`);
            }
        } finally {
            recordWrite?.(offer.source, Math.round(performance.now() - started));
        }
    }

    return { created: written.length, failed, written };
}

/** Backfill only an empty existing page, never change its properties or manual content. */
export async function backfillDescription(offer: JobOffer, pageId: string, token: string): Promise<'written' | 'missing' | 'nonempty' | 'generated-only-review' | 'failed'> {
    const description = buildDescriptionToggle(offer);
    if (!description) return 'missing';
    // Real Notion page IDs are UUIDs; do not allow arbitrary path construction.
    if (!blockId.test(pageId)) return 'failed';
    const endpoint = `${NOTION_API}/blocks/${pageId}/children`;
    try {
        const initial = await notionRequest(endpoint + '?page_size=100', 'GET', token, undefined);
        if (!initial.ok) return 'failed';
        const data = initial.data as { results: unknown[]; has_more: boolean; next_cursor?: string };
        const more = nextCursor(data);
        if (data.results.length || more) {
            // Legacy generated-only placeholders must be reviewed separately. Never archive or replace a block here.
            const old = data.results as TextBlock[];
            const strings = (b: TextBlock) => b.paragraph?.rich_text?.map((t) => t.text?.content ?? '').join('') ?? '';
            if (!data.has_more && old.length > 0 && old.every(b => b.type === 'paragraph' &&
                (strings(b) === 'Original URL: ' + offer.url || /^Captured: \d{4}-\d{2}-\d{2}T[0-9:.]+Z$/.test(strings(b))))) return 'generated-only-review';
            return 'nonempty';
        }
        if (await appendAndVerify(pageId, description, token)) return 'written';
    } catch {
        // A lost response can mean a partial write. Never append a second toggle here.
    }
    log.warning(`Notion backfill needs review for page ${pageId}.`);
    return 'failed';
}

// Validate only the fields we write. Never create select options or change the database.
export async function checkNotionSchema(token: string, databaseId: string, sources: string[]) {
    const response = await notionRequest(
        `${NOTION_API}/databases/${encodeURIComponent(databaseId)}`, 'GET', token, undefined,
    ).catch((error: unknown) => {
        throw new Error('Notion schema check failed: ' + failureReason(error));
    });
    if (!response.ok) throw new Error('Notion schema check failed: HTTP ' + response.status);
    const data = response.data as {
        properties?: Record<string, { type?: string; select?: { options?: { name: string }[] } }>;
    };
    const required = {
        Name: 'title', Company: 'rich_text', Location: 'rich_text', Salary: 'rich_text',
        Source: 'select', URL: 'url', Query: 'rich_text', Scraped: 'date',
    };
    for (const [name, type] of Object.entries(required)) {
        if (data?.properties?.[name]?.type !== type) {
            throw new Error(`Notion schema mismatch: ${name} must be ${type}`);
        }
    }
    const options = data.properties?.Source.select?.options;
    if (!Array.isArray(options)) throw new Error('Notion schema check failed: missing Source options');
    const names = new Set(options.map(option => option?.name));
    const missing = sources.filter(id => !names.has(id));
    if (missing.length) throw new Error('Notion Source options missing: ' + missing.join(', '));
}

/**
 * Reads every URL already stored in the Notion database, following pagination.
 * Used before scraping so offers already in Notion are skipped.
 * Throws on any API error, so the run stops instead of pushing duplicates.
 */
export async function loadExistingPages(token: string, databaseId: string): Promise<Map<string, string[]>> {
    const urls = new Map<string, string[]>();
    const cursors = new Set<string>();
    let cursor: string | undefined;

    do {
        const res = await notionRequest(
            `${NOTION_API}/databases/${databaseId}/query`,
            'POST',
            token,
            { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) },
        ).catch((error: unknown) => {
            throw new Error(`Notion database query failed: ${failureReason(error)}`);
        });
        if (!res.ok) throw new Error(`Notion database query failed: ${res.status}`);
        const data = res.data as {
            results: Array<{ id?: string; properties?: { URL?: { url?: string | null } } }>;
            has_more: boolean;
            next_cursor: string | null;
        };
        cursor = nextCursor(data, cursors);
        for (const page of data.results) {
            const url = page.properties?.URL?.url;
            if (url && !page.id) throw new Error('Notion query returned an offer URL without its page ID.');
            if (url && page.id) {
                const key = canonicalId(url);
                urls.set(key, [...new Set([...(urls.get(key) ?? []), page.id])]);
            }
        }
    } while (cursor);

    return urls;
}

export async function loadExistingUrls(token: string, databaseId: string): Promise<Set<string>> {
    return new Set((await loadExistingPages(token, databaseId)).keys());
}

function richText(value: string | null) {
    return { rich_text: value ? [{ text: { content: value.slice(0, 2000) } }] : [] };
}