import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    buildDescriptionToggle,
    descriptionState,
    readDescription,
    descriptionFingerprint,
} from '../src/description.js';
import { backfillDescription, pushToNotion } from '../src/notion.js';
import { pendingMetadata, retryCandidates } from '../src/pending-descriptions.js';
import { deduplicateOffers } from '../src/dedup.js';
import type { JobOffer } from '../src/types.js';

const fixture = (text: string | null, state?: 'complete' | 'partial' | 'missing'): JobOffer => ({
    id: 'jobs.cz:fixture',
    source: 'jobs.cz',
    title: 'Data Engineer',
    company: 'Fixture',
    location: 'Brno',
    salary: null,
    url: 'https://example.invalid/job/fixture',
    query: 'data engineer',
    scrapedAt: '2026-01-01T00:00:00Z',
    descriptionText: text,
    ...(state ? { descriptionState: state } : {}),
});
const FULL = 'Complete description\nResponsibilities and requirements.';
const PARTIAL = 'Preview of the posting...';
const PAGE = '2a3b4c5d-0000-4000-8000-000000000001';
const BLOCK = '2a3b4c5d-0000-4000-8000-000000000002';
const COMPLETE_BLOCK = '2a3b4c5d-0000-4000-8000-000000000003';
const MANUAL = '2a3b4c5d-0000-4000-8000-000000000004';
afterEach(() => vi.unstubAllGlobals());

describe('description coverage contract', () => {
    it('never classifies an unverified listing excerpt or flagged preview as complete', () => {
        expect(readDescription({ description_text: FULL })).toEqual({
            descriptionText: FULL,
            descriptionState: 'partial',
        });
        expect(readDescription({ description_text: FULL, descriptionTruncated: true })).toEqual({
            descriptionText: FULL,
            descriptionState: 'partial',
        });
        expect(readDescription({ description_text: FULL, descriptionTruncated: false })).toEqual({
            descriptionText: FULL,
            descriptionState: 'complete',
        });
        expect(readDescription({})).toEqual({ descriptionText: null, descriptionState: 'missing' });
    });
    it('labels real partial text without losing it and never creates a toggle for no text', () => {
        const toggle = buildDescriptionToggle(fixture(PARTIAL, 'partial'))!;
        expect(descriptionState(fixture(PARTIAL, 'partial'))).toBe('partial');
        expect(JSON.stringify(toggle)).toContain('Incomplete job description');
        expect(JSON.stringify(toggle)).toContain(PARTIAL);
        expect(buildDescriptionToggle(fixture(null))).toBeNull();
    });
    it('prefers complete over partial, and partial over missing for the same vacancy', () => {
        expect(deduplicateOffers([fixture(null), fixture(PARTIAL, 'partial')])[0].descriptionText).toBe(
            PARTIAL,
        );
        expect(
            deduplicateOffers([fixture('Short preview', 'partial'), fixture(FULL, 'complete')])[0]
                .descriptionText,
        ).toBe(FULL);
    });
    it('stores only metadata for retry and reselects an eligible vacancy without rediscovery', () => {
        const pending = pendingMetadata(fixture(PARTIAL, 'partial'));
        expect(JSON.stringify(pending)).not.toContain(PARTIAL);
        expect(pending).not.toHaveProperty('descriptionText');
        expect(retryCandidates([pending], ['jobs.cz'], 5).map((o) => o.id)).toEqual(['jobs.cz:fixture']);
        expect(retryCandidates([pending], ['mpsv.cz'], 5)).toEqual([]);
    });
    it('has a write representation for descriptions exceeding 99 blocks', () => {
        const text = 'Č'.repeat(198001);
        const value = buildDescriptionToggle(fixture(text, 'complete'));
        expect(value).not.toBeNull();
        expect(JSON.stringify(value)).toContain('Č'.repeat(2000));
    });
});

type Block = {
    id?: string;
    type: string;
    toggle?: { rich_text: unknown[]; children?: Block[] };
    paragraph?: { rich_text: unknown[] };
    archived?: boolean;
};
function notionFixture(initial: Block[] = [], startingChildren: Block[] = []) {
    let rows = initial,
        serial = 0;
    const children = new Map<string, Block[]>([[BLOCK, startingChildren]]);
    const requests: { method: string; url: string; body?: Record<string, unknown> }[] = [];
    const newBlock = (b: Block) => ({
        ...b,
        id: serial++ === 0 && !rows.some((r) => r.id === BLOCK) ? BLOCK : COMPLETE_BLOCK,
    });
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
        const url = new URL(input),
            method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(String(init.body)) : undefined;
        requests.push({ method, url: url.pathname, body });
        const response = (x: unknown) => new Response(JSON.stringify(x));
        if (url.pathname === '/v1/pages' && method === 'POST') {
            for (const raw of body.children ?? []) {
                const b = newBlock(raw);
                rows.push(b);
                children.set(b.id!, b.toggle?.children ?? []);
            }
            return response({ id: PAGE });
        }
        if (url.pathname === `/v1/blocks/${PAGE}/children`) {
            if (method === 'GET')
                return response({ results: rows.filter((x) => !x.archived), has_more: false });
            if (method === 'PATCH') {
                const added = body.children.map(newBlock);
                rows.push(...added);
                for (const b of added) children.set(b.id!, b.toggle?.children ?? []);
                return response({ results: added });
            }
        }
        const match = url.pathname.match(/^\/v1\/blocks\/([^/]+)(\/children)?$/);
        if (match) {
            const [, id, child] = match;
            if (child) {
                const list = children.get(id) ?? [];
                if (method === 'GET') {
                    const offset = Number(url.searchParams.get('start_cursor') ?? 0);
                    return response({
                        results: list.slice(offset, offset + 100),
                        has_more: offset + 100 < list.length,
                        next_cursor: String(offset + 100),
                    });
                }
                if (method === 'PATCH') {
                    expect(body.children.length).toBeLessThanOrEqual(100);
                    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThanOrEqual(500000);
                    list.push(...body.children);
                    children.set(id, list);
                    return response({ results: body.children });
                }
            } else if (method === 'DELETE') {
                rows = rows.map((b) => (b.id === id ? { ...b, archived: true } : b));
                return response({ id, archived: true });
            } else if (method === 'PATCH') {
                rows = rows.map((b) =>
                    b.id === id ? { ...b, toggle: { ...b.toggle!, ...body.toggle } } : b,
                );
                return response({ id });
            }
        }
        throw Error('unexpected network fixture');
    });
    return { requests, rows: () => rows, children };
}

describe('Notion description write and recovery', () => {
    it('writes and reads back the full 100+ block body in bounded batches', async () => {
        const mock = notionFixture();
        const text = 'Č'.repeat(198001);
        const result = await pushToNotion([fixture(text, 'complete')], 'fixture-token', 'fixture-db');
        expect(result.created).toBe(1);
        expect(result.verified).toHaveLength(1);
        const paragraphs = mock.children.get(BLOCK)!;
        expect(
            paragraphs
                .slice(0, -1)
                .map((b) => (b.paragraph!.rich_text[0] as { text: { content: string } }).text.content)
                .join(''),
        ).toBe(text);
        expect(mock.requests.filter((r) => r.method === 'PATCH').length).toBeGreaterThan(0);
        expect(mock.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
    }, 20000);
    it('upgrades only its own verified partial toggle, preserving manual notes and the page ID', async () => {
        const partial = buildDescriptionToggle(fixture(PARTIAL, 'partial')) as unknown as Block;
        const generated = { blockId: BLOCK, hash: descriptionFingerprint(partial.toggle!.children!) };
        const manual: Block = { id: MANUAL, type: 'paragraph', paragraph: { rich_text: [] } };
        const mock = notionFixture([manual, { ...partial, id: BLOCK }], partial.toggle!.children!);
        expect(await backfillDescription(fixture(FULL, 'complete'), PAGE, 'fixture-token', generated)).toBe(
            'written',
        );
        expect(mock.requests.filter((r) => r.method === 'POST')).toHaveLength(0);
        expect(mock.requests.filter((r) => r.method === 'DELETE').map((r) => r.url)).toEqual([
            `/v1/blocks/${BLOCK}`,
        ]);
        expect(mock.rows().find((r) => r.id === MANUAL)).toEqual(manual);
        expect(mock.children.get(COMPLETE_BLOCK)).toEqual(
            (buildDescriptionToggle(fixture(FULL, 'complete')) as unknown as Block).toggle!.children,
        );
    }, 20000);
    it('does not replace a partial toggle whose contents were edited by the user', async () => {
        const partial = buildDescriptionToggle(fixture(PARTIAL, 'partial')) as unknown as Block;
        const generated = { blockId: BLOCK, hash: descriptionFingerprint(partial.toggle!.children!) };
        const changed = [
            ...partial.toggle!.children!,
            { type: 'paragraph', paragraph: { rich_text: [{ text: { content: 'Manual note' } }] } },
        ];
        const mock = notionFixture([{ ...partial, id: BLOCK }], changed);
        expect(await backfillDescription(fixture(FULL, 'complete'), PAGE, 'fixture-token', generated)).toBe(
            'generated-only-review',
        );
        expect(
            mock.requests.filter((r) => r.method === 'PATCH' || r.method === 'DELETE' || r.method === 'POST'),
        ).toHaveLength(0);
    }, 20000);
});

it('retains a title-matched detail excerpt, not an unrelated vacancy or a flagged full claim', async () => {
    const { extractPageDescription } = await import('../src/page-description.js');
    const html = `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Data Engineer', description: '<p>Preview of duties...</p>', descriptionTruncated: true })}</script>`;
    const url = new URL('https://example.invalid/job/fixture');
    expect(extractPageDescription(html, url, 'Data Engineer')).toBeNull();
    expect(extractPageDescription(html, url, 'Data Engineer', true)).toBe('Preview of duties...');
    expect(extractPageDescription(html, url, 'Unrelated', true)).toBeNull();
});

// Permanently unavailable offers must not starve other pending jobs.
it('retries unattempted or least-recently tried records first', () => {
    const first = { ...pendingMetadata(fixture(null)), lastAttemptAt: '2026-01-03T00:00:00Z' };
    const next = pendingMetadata({
        ...fixture(null),
        id: 'jobs.cz:other',
        url: 'https://example.invalid/job/other',
    });
    expect(retryCandidates([first, next], ['jobs.cz'], 1).map((o) => o.id)).toEqual(['jobs.cz:other']);
});

it('does not append a third description after an ambiguous replacement left a second partial toggle', async () => {
    const partial = buildDescriptionToggle(fixture(PARTIAL, 'partial')) as unknown as Block;
    const generated = { blockId: BLOCK, hash: descriptionFingerprint(partial.toggle!.children!) };
    const mock = notionFixture(
        [
            { ...partial, id: BLOCK },
            { ...partial, id: COMPLETE_BLOCK },
        ],
        partial.toggle!.children!,
    );
    expect(await backfillDescription(fixture(FULL, 'complete'), PAGE, 'fixture-token', generated)).toBe(
        'generated-only-review',
    );
    expect(
        mock.requests.filter((r) => r.method === 'PATCH' || r.method === 'DELETE' || r.method === 'POST'),
    ).toHaveLength(0);
}, 20000);

it('retry candidates do not expose storage ownership or attempt metadata as offer fields', () => {
    const entry = pendingMetadata(
        fixture(PARTIAL, 'partial'),
        { blockId: BLOCK, hash: 'fixture' },
        PAGE,
        '2026-01-03T00:00:00Z',
    );
    const [offer] = retryCandidates([entry], ['jobs.cz'], 1);
    expect(offer).not.toHaveProperty('generated');
    expect(offer).not.toHaveProperty('pageId');
    expect(offer).not.toHaveProperty('lastAttemptAt');
    expect(offer.descriptionText).toBeNull();
});
