import { log } from 'apify';
import type { JobOffer } from './types.js';
import { canonicalId } from './canonical.js';
import {
    buildDescriptionToggle,
    descriptionFingerprint,
    descriptionState,
    DESCRIPTION_TOGGLE_LABEL,
    PARTIAL_DESCRIPTION_LABEL,
    NOTION_CHILD_LIMIT,
} from './description.js';
import type { GeneratedDescription } from './pending-descriptions.js';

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
 * Calls the Notion API with spacing, a finite request deadline and bounded retries.
 * Only safe reads retry ambiguous transport/server failures; writes retry explicit rate-limit rejection.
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

    const readOnly = method === 'GET' || (method === 'POST' && url.endsWith('/query'));
    const RETRY_LIMIT_MS = 30_000;
    const timeoutMs = 20_000;
    for (let attempt = 1; ; attempt++) {
        const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
        if (wait > 0) await sleep(wait);
        lastRequestAt = Date.now();

        let res: Response;
        try {
            res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
        } catch (error) {
            // A failed create/append/delete may already have taken effect. Never resend it blindly.
            if (!readOnly || attempt >= MAX_ATTEMPTS) throw error;
            await sleep(Math.min(RETRY_LIMIT_MS, 1000 * 2 ** attempt));
            continue;
        }
        const retryable = res.status === 429 || (readOnly && [408, 500, 502, 503, 504].includes(res.status));
        if (!retryable || attempt >= MAX_ATTEMPTS) return res;
        const header = res.headers.get('retry-after');
        const numeric = header !== null && /^\d+(?:\.\d+)?$/.test(header);
        const providerDelay =
            header === null ? NaN : numeric ? Number(header) * 1000 : Date.parse(header) - Date.now();
        const delayMs = Number.isFinite(providerDelay) ? Math.max(0, providerDelay) : 1000 * 2 ** attempt;
        if (delayMs > RETRY_LIMIT_MS) return res;
        await res.body?.cancel();
        log.warning(
            `Notion HTTP ${res.status}; retrying in ${delayMs} ms (attempt ${attempt} of ${MAX_ATTEMPTS}).`,
        );
        await sleep(delayMs);
    }
}

type Rich = { text?: { content?: string; link?: { url?: string } } };
type Block = {
    id?: string;
    type: string;
    has_children?: boolean;
    toggle?: { rich_text: Rich[]; children?: Block[] };
    paragraph?: { rich_text: Rich[] };
};
type SourcePropertyType = 'rich_text' | 'select';
type DescriptionWrite = {
    offer: JobOffer;
    pageId?: string;
    generated?: GeneratedDescription;
    verified: boolean;
};
const uuid = (id: unknown): id is string =>
    typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const label = (b: Block) =>
    b.type === 'toggle' && b.toggle?.rich_text?.map((r) => r.text?.content ?? '').join('');
const childrenUrl = (id: string) => `${NOTION_API}/blocks/${id}/children`;
const MAX_PAYLOAD_BYTES = 500000;

async function listChildren(id: string, token: string): Promise<Block[]> {
    if (!uuid(id)) throw new Error('Invalid Notion block ID');
    const items: Block[] = [];
    const cursors = new Set<string>();
    let cursor: string | null = null;
    do {
        const u: string =
            childrenUrl(id) +
            '?page_size=100' +
            (cursor ? '&start_cursor=' + encodeURIComponent(cursor) : '');
        const res = await notionRequest(u, 'GET', token, undefined);
        if (!res.ok) throw new Error('Notion description read failed');
        const data = (await res.json()) as { results?: Block[]; has_more?: boolean; next_cursor?: string };
        if (!Array.isArray(data.results) || typeof data.has_more !== 'boolean')
            throw new Error('Invalid Notion block response');
        items.push(...data.results);
        if (!data.has_more) return items;
        if (!data.next_cursor || cursors.has(data.next_cursor)) throw new Error('Invalid Notion cursor');
        cursor = data.next_cursor;
        cursors.add(cursor);
    } while (cursor);
    return items;
}

const bodyBytes = (body: unknown) => Buffer.byteLength(JSON.stringify(body), 'utf8');
function fits(blocks: Block[]) {
    return blocks.length <= NOTION_CHILD_LIMIT && bodyBytes({ children: blocks }) <= MAX_PAYLOAD_BYTES - 1024;
}
function blockWithoutText(description: Block): Block {
    return {
        ...description,
        toggle: { rich_text: [{ text: { content: PARTIAL_DESCRIPTION_LABEL } }], children: [] },
    };
}
function representation(offer: JobOffer): Block | null {
    return buildDescriptionToggle(offer) as unknown as Block | null;
}

/** Write batches to a fresh generated toggle. No retry after an ambiguous write. */
async function finishToggle(
    blockId: string,
    description: Block,
    initialChildren: Block[],
    token: string,
): Promise<{ verified: boolean; generated?: GeneratedDescription }> {
    const expected = description.toggle!.children!;
    let actual = initialChildren;
    // Initial empty or exactly matching prefix only. Never change user data.
    if (
        actual.length > expected.length ||
        descriptionFingerprint(actual) !== descriptionFingerprint(expected.slice(0, actual.length))
    )
        return { verified: false };
    try {
        while (actual.length < expected.length) {
            let end = actual.length + 1;
            while (end < expected.length && fits(expected.slice(actual.length, end + 1))) end++;
            const batch = expected.slice(actual.length, end);
            if (!fits(batch)) throw new Error('Notion description block is too large');
            const res = await notionRequest(childrenUrl(blockId), 'PATCH', token, { children: batch });
            if (!res.ok) break;
            const next = await listChildren(blockId, token);
            if (
                next.length !== end ||
                descriptionFingerprint(next) !== descriptionFingerprint(expected.slice(0, end))
            )
                return { verified: false };
            actual = next;
        }
    } catch {
        /* Reconcile by readback, not by resending a write. */
    }
    try {
        actual = await listChildren(blockId, token);
    } catch {
        return { verified: false };
    }
    if (
        actual.length > expected.length ||
        descriptionFingerprint(actual) !== descriptionFingerprint(expected.slice(0, actual.length))
    )
        return { verified: false };
    const generated = { blockId, hash: descriptionFingerprint(actual) };
    return {
        verified: actual.length === expected.length && generated.hash === descriptionFingerprint(expected),
        generated,
    };
}

async function appendDescription(
    pageId: string,
    description: Block,
    token: string,
): Promise<{ verified: boolean; generated?: GeneratedDescription }> {
    const full = description.toggle!.children!;
    const small = fits(full) && bodyBytes({ children: [description] }) <= MAX_PAYLOAD_BYTES - 1024;
    const res = await notionRequest(childrenUrl(pageId), 'PATCH', token, {
        children: [small ? description : blockWithoutText(description)],
    });
    if (!res.ok) return { verified: false };
    const appended = (await res.json()) as { results?: Block[] };
    const block = appended.results?.[0];
    if (block?.type !== 'toggle' || !uuid(block.id)) return { verified: false };
    const id = block.id;
    const actual = await listChildren(id, token);
    const write = await finishToggle(id, description, actual, token);
    if (write.verified && !small && label(description) === DESCRIPTION_TOGGLE_LABEL) {
        const update = await notionRequest(`${NOTION_API}/blocks/${id}`, 'PATCH', token, {
            toggle: { rich_text: description.toggle!.rich_text },
        });
        if (!update.ok) return { ...write, verified: false };
        if (
            !(await listChildren(pageId, token)).some(
                (b) => b.id === id && label(b) === DESCRIPTION_TOGGLE_LABEL,
            )
        )
            return { ...write, verified: false };
    }
    return write;
}

/** Creates one page per provided offer. The main pipeline decides eligibility; never changes manual properties. */
export async function pushToNotion(
    offers: JobOffer[],
    token: string,
    databaseId: string,
    sourcePropertyType: SourcePropertyType = 'rich_text',
): Promise<{
    created: number;
    failed: number;
    written: JobOffer[];
    verified: JobOffer[];
    outcomes: DescriptionWrite[];
}> {
    const written: JobOffer[] = [],
        verified: JobOffer[] = [],
        outcomes: DescriptionWrite[] = [];
    let failed = 0;
    for (const offer of offers) {
        const description = representation(offer);
        const body = {
            parent: { database_id: databaseId },
            properties: {
                Name: { title: [{ text: { content: offer.title.slice(0, 2000) } }] },
                Company: richText(offer.company),
                Location: richText(offer.location),
                Salary: richText(offer.salary),
                Source:
                    sourcePropertyType === 'select'
                        ? { select: { name: offer.source } }
                        : richText(offer.source),
                URL: { url: offer.url },
                Query: richText(offer.query),
                Scraped: { date: { start: offer.scrapedAt } },
            },
            ...(description ? { children: [description] } : {}),
        };
        const small =
            !description || (fits(description.toggle!.children!) && bodyBytes(body) <= MAX_PAYLOAD_BYTES);
        if (description && !small) body.children = [blockWithoutText(description)];
        const outcome: DescriptionWrite = { offer, verified: false };
        outcomes.push(outcome);
        try {
            const res = await notionRequest(`${NOTION_API}/pages`, 'POST', token, body);
            if (!res.ok) {
                failed++;
                log.warning(`Notion create rejected: HTTP ${res.status}`);
                continue;
            }
            written.push(offer);
            // A successful HTTP response proves creation, not the description content.
            const page = (await res.json()) as { id?: string };
            if (!uuid(page.id)) continue;
            outcome.pageId = page.id;
            if (!description) continue;
            const want = small ? label(description) : PARTIAL_DESCRIPTION_LABEL;
            const blocks = (await listChildren(page.id, token)).filter((b) => label(b) === want);
            if (blocks.length !== 1 || !uuid(blocks[0].id)) continue;
            const blockId = blocks[0].id;
            const actual = await listChildren(blockId, token);
            const result = await finishToggle(blockId, description, actual, token);
            outcome.generated = result.generated;
            if (!result.verified) continue;
            if (!small && label(description) === DESCRIPTION_TOGGLE_LABEL) {
                const update = await notionRequest(`${NOTION_API}/blocks/${blockId}`, 'PATCH', token, {
                    toggle: { rich_text: description.toggle!.rich_text },
                });
                if (!update.ok) continue;
                if (
                    !(await listChildren(page.id, token)).some(
                        (b) => b.id === blockId && label(b) === DESCRIPTION_TOGGLE_LABEL,
                    )
                )
                    continue;
            }
            outcome.verified = true;
            if (descriptionState(offer) === 'complete') verified.push(offer);
        } catch {
            // Ambiguous create or readback: leave the persisted pending record for reconciliation; never blindly recreate.
            if (!written.includes(offer)) failed++;
            log.warning(`Notion create or description verification failed for source ${offer.source}`);
        }
    }
    return { created: written.length, failed, written, verified, outcomes };
}

/** Complete an empty page or replace exactly our unchanged generated partial toggle after verified append. */
export async function backfillDescription(
    offer: JobOffer,
    pageId: string,
    token: string,
    generated?: GeneratedDescription,
    onGenerated?: (generated: GeneratedDescription) => void,
): Promise<'written' | 'partial' | 'missing' | 'nonempty' | 'generated-only-review' | 'failed'> {
    const description = representation(offer);
    if (!description) return 'missing';
    if (!uuid(pageId)) return 'failed';
    try {
        const initial = await listChildren(pageId, token);
        if (!initial.length) {
            const result = await appendDescription(pageId, description, token);
            if (result.generated) onGenerated?.(result.generated);
            return result.verified
                ? descriptionState(offer) === 'complete'
                    ? 'written'
                    : 'partial'
                : 'failed';
        }
        if (!generated) {
            const legacy = initial.every(
                (b) =>
                    b.type === 'paragraph' &&
                    (b.paragraph?.rich_text?.map((t) => t.text?.content ?? '').join('') ===
                        'Original URL: ' + offer.url ||
                        /^Captured: \d{4}-\d{2}-\d{2}T[0-9:.]+Z$/.test(
                            b.paragraph?.rich_text?.map((t) => t.text?.content ?? '').join('') ?? '',
                        )),
            );
            return legacy ? 'generated-only-review' : 'nonempty';
        }
        if (descriptionState(offer) !== 'complete') return 'partial';
        const old = initial.find((b) => b.id === generated.blockId && label(b) === PARTIAL_DESCRIPTION_LABEL);
        if (
            !old ||
            !uuid(old.id) ||
            descriptionFingerprint(await listChildren(old.id, token)) !== generated.hash
        )
            return 'generated-only-review';
        if (initial.filter((b) => label(b) === PARTIAL_DESCRIPTION_LABEL).length !== 1)
            return 'generated-only-review';
        const existing = initial.filter((b) => label(b) === DESCRIPTION_TOGGLE_LABEL);
        if (existing.length > 1) return 'generated-only-review';
        if (existing.length) {
            const current = existing[0];
            if (
                !uuid(current.id) ||
                descriptionFingerprint(await listChildren(current.id, token)) !==
                    descriptionFingerprint(description.toggle!.children!)
            )
                return 'generated-only-review';
        } else {
            const result = await appendDescription(pageId, description, token);
            if (!result.verified) return 'failed';
        }
        // Recheck the old content and only remove the generated copy after proof of the complete one.
        if (descriptionFingerprint(await listChildren(old.id, token)) !== generated.hash)
            return 'generated-only-review';
        const removed = await notionRequest(`${NOTION_API}/blocks/${old.id}`, 'DELETE', token, undefined);
        if (!removed.ok) return 'failed';
        return (await listChildren(pageId, token)).some((b) => b.id === old.id) ? 'failed' : 'written';
    } catch {
        return 'failed';
    }
}

/** Verify the target property mapping before collection. This checks readable schema, not write permission. */
export async function preflightNotionDatabase(
    token: string,
    databaseId: string,
): Promise<SourcePropertyType> {
    const required = {
        Name: 'title',
        Company: 'rich_text',
        Location: 'rich_text',
        Salary: 'rich_text',
        URL: 'url',
        Query: 'rich_text',
        Scraped: 'date',
    };
    const res = await notionRequest(
        `${NOTION_API}/databases/${encodeURIComponent(databaseId)}`,
        'GET',
        token,
        undefined,
    );
    if (!res.ok) throw new Error('Notion database preflight failed: HTTP ' + res.status);
    const data = (await res.json()) as { properties?: Record<string, { type?: string }> };
    for (const [name, type] of Object.entries(required)) {
        const actual = data.properties?.[name]?.type;
        if (actual !== type)
            throw new Error(
                `Notion database property mismatch: ${name} (expected ${type}, received ${actual ?? 'missing'})`,
            );
    }
    const sourceType = data.properties?.Source?.type;
    if (sourceType !== 'rich_text' && sourceType !== 'select')
        throw new Error(
            `Notion database property mismatch: Source (expected rich_text or select, received ${sourceType ?? 'missing'})`,
        );
    return sourceType;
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
        const res = await notionRequest(`${NOTION_API}/databases/${databaseId}/query`, 'POST', token, {
            page_size: 100,
            ...(cursor ? { start_cursor: cursor } : {}),
        });
        if (!res.ok) {
            throw new Error(`Notion database query failed: HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
            results: Array<{ id?: string; properties?: { URL?: { url?: string | null } } }>;
            has_more: boolean;
            next_cursor: string | null;
        };
        if (!Array.isArray(data.results) || typeof data.has_more !== 'boolean')
            throw new Error('Invalid Notion query response');
        for (const page of data.results) {
            const url = page.properties?.URL?.url;
            if (url && !page.id) throw new Error('Notion query returned an offer URL without its page ID.');
            if (url && page.id) {
                const key = canonicalId(url);
                urls.set(key, [...new Set([...(urls.get(key) ?? []), page.id])]);
            }
        }
        if (!data.has_more) break;
        if (typeof data.next_cursor !== 'string' || !data.next_cursor || cursors.has(data.next_cursor))
            throw new Error('Invalid Notion query cursor');
        cursor = data.next_cursor;
        cursors.add(cursor);
    } while (cursor);

    return urls;
}

export async function loadExistingUrls(token: string, databaseId: string): Promise<Set<string>> {
    return new Set((await loadExistingPages(token, databaseId)).keys());
}

function richText(value: string | null) {
    return { rich_text: value ? [{ text: { content: value.slice(0, 2000) } }] : [] };
}
