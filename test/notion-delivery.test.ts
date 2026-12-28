import { withDatabaseSchema } from './notion-schema-fixture.js';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { JobOffer } from '../src/types.js';
import { backfillDescription, pushToNotion } from '../src/notion.js';

const page = 'ad453d43-0000-4000-8000-000000000001';
const toggle = 'ad453d43-0000-4000-8000-000000000002';
const url = 'https://jobs.lever.co/fixture/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const offer: JobOffer = {
    id: url,
    url,
    title: 'Data Engineer',
    company: 'Fixture',
    source: 'lever.co',
    location: 'Brno',
    salary: null,
    scrapedAt: '2026-01-01T00:00:00.000Z',
    query: '',
    descriptionText: null,
};
const io = vi.hoisted(() => ({ data: vi.fn(), seen: vi.fn(), warn: vi.fn(), input: vi.fn() }));
vi.mock('apify', () => ({
    Actor: {
        init: vi.fn(),
        exit: vi.fn(),
        getInput: io.input,
        getValue: vi.fn(),
        setValue: io.seen,
        pushData: io.data,
    },
    log: { warning: io.warn, info: vi.fn() },
}));

let time = Date.now();
beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.spyOn(Date, 'now').mockImplementation(() => (time += 1000));
});
afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

type Paragraph = {
    type: 'paragraph';
    paragraph: { rich_text: { text: { content: string; link?: { url: string } } }[] };
};
const long = 'Příprava\n' + 'x'.repeat(198001) + '🚀';
function endpoint(fault = '') {
    const saved: Paragraph[] = [];
    const requests: string[] = [];
    const sizes: number[] = [];
    let created = 0;
    let properties: Record<string, unknown> | undefined;
    let listing = false;
    let throttled = false;
    vi.stubGlobal('fetch', withDatabaseSchema(async (input: string, init: RequestInit) => {
        const u = new URL(input);
        if (u.hostname === 'api.lever.co' && u.pathname === '/v0/postings/fixture' && !listing) {
            listing = true;
            return Response.json([
                {
                    id: url.split('/').at(-1),
                    hostedUrl: url,
                    text: offer.title,
                    categories: { location: 'Brno' },
                    descriptionPlain: long,
                    lists: [{ text: 'Skills', content: '<li>SQL</li>' }],
                    additionalPlain: 'Benefits.',
                    salaryDescriptionPlain: 'Salary.',
                },
            ]);
        }
        if (u.origin !== 'https://api.notion.com') throw Error('Unexpected request');
        requests.push(init.method + ' ' + u.pathname);
        const body = init.body ? JSON.parse(String(init.body)) : {};
        sizes.push(Buffer.byteLength(JSON.stringify(body)));
        if (sizes.at(-1)! > 500000) return new Response(null, { status: 413 });
        if (u.pathname === '/v1/databases/fixture/query')
            return Response.json({ results: [], has_more: false });
        if (u.pathname === '/v1/pages' && init.method === 'POST') {
            properties = body.properties;
            created++;
            if (body.properties.Source.select?.name !== 'lever.co')
                return new Response(null, { status: 400 });
            if (body.children) saved.push(...body.children[0].toggle.children);
            return Response.json({ id: page });
        }
        if (u.pathname === '/v1/blocks/' + page + '/children') {
            if (init.method === 'GET') return Response.json({ results: [], has_more: false });
            if (body.properties || body.children.length !== 1 || body.children[0].type !== 'toggle')
                return new Response(null, { status: 400 });
            const rows = body.children[0].toggle.children;
            if (rows.length > 100) return new Response(null, { status: 400 });
            saved.push(...rows);
            return Response.json({ results: [{ type: 'toggle', id: toggle }] });
        }
        if (u.pathname === '/v1/blocks/' + toggle + '/children') {
            if (init.method === 'PATCH') {
                if (body.children.length > 100 || body.properties) return new Response(null, { status: 400 });
                if (fault === 'rate limit' && !throttled) {
                    throttled = true;
                    return Response.json(
                        { code: 'rate_limited' },
                        { status: 429, headers: { 'retry-after': '1' } },
                    );
                }
                saved.push(...body.children);
                if (fault === 'lost response') throw Error('Disconnected after append');
                return Response.json({ results: body.children });
            }
            const start = Number(u.searchParams.get('start_cursor') ?? 0);
            const results = structuredClone(saved.slice(start, start + 50));
            const next = start + results.length;
            if (!start && fault === 'text') results[0].paragraph.rich_text[0].text.content = 'edited';
            if (next === saved.length && fault === 'link')
                results.at(-1)!.paragraph.rich_text.at(-1)!.text.link = { url: 'https://example.invalid/' };
            return Response.json({
                results,
                has_more: next < saved.length,
                next_cursor: next < saved.length ? String(next) : null,
            });
        }
        throw Error('Unexpected endpoint');
    }));
    return {
        saved,
        requests,
        sizes,
        get created() {
            return created;
        },
        get properties() {
            return properties;
        },
    };
}
function checkBody(rows: Paragraph[], text: string) {
    const parts = rows.slice(0, -1).flatMap((b) => b.paragraph.rich_text.map((t) => t.text.content));
    expect(parts.every((v) => v.length <= 2000)).toBe(true);
    expect(parts.join('') === text).toBe(true);
    expect(rows.at(-1)?.paragraph.rich_text.at(-1)?.text).toEqual({ content: url, link: { url } });
}

test('metadata retains the URL and sends only the eight existing mapped fields', async () => {
    const mock = endpoint();
    const result = await pushToNotion([offer], 'synthetic', 'fixture');
    expect(result.created).toBe(1);
    expect(mock.properties).toEqual({
        Name: { title: [{ text: { content: offer.title } }] },
        Company: { rich_text: [{ text: { content: offer.company } }] },
        Location: { rich_text: [{ text: { content: offer.location } }] },
        Salary: { rich_text: [] },
        Source: { select: { name: 'lever.co' } },
        URL: { url },
        Query: { rich_text: [] },
        Scraped: { date: { start: offer.scrapedAt } },
    });
    expect(mock.saved).toHaveLength(0);
});
test.each([198000, 198001])('preserves %i characters and the final link', async (size) => {
    const mock = endpoint();
    const descriptionText = 'a'.repeat(size);
    const result = await pushToNotion([{ ...offer, descriptionText }], 'synthetic', 'fixture');
    expect(result.failed).toBe(0);
    checkBody(mock.saved, descriptionText);
    expect(mock.requests.filter((s) => s.startsWith('GET')).length).toBe(size === 198000 ? 0 : 3);
});
test('byte limit can require batches below 99 chunks', async () => {
    const mock = endpoint();
    const descriptionText = '界'.repeat(180000);
    const result = await pushToNotion([{ ...offer, descriptionText }], 'synthetic', 'fixture');
    expect(result.failed).toBe(0);
    expect(Math.max(...mock.sizes)).toBeLessThanOrEqual(500000);
    checkBody(mock.saved, descriptionText);
});
test('opt-in backfill appends and reads all pages without modifying properties', async () => {
    const mock = endpoint();
    expect(await backfillDescription({ ...offer, descriptionText: long }, page, 'synthetic')).toBe('written');
    expect(mock.created).toBe(0);
    checkBody(mock.saved, long);
});
test.each(['', 'text', 'link', 'lost response'])(
    'Actor only completes verified batches, fault "%s"',
    async (fault) => {
        const mock = endpoint(fault);
        vi.stubEnv('NOTION_TOKEN', 'synthetic');
        vi.stubEnv('notion_database_id', 'fixture');
        io.input.mockReturnValue({
            sources: ['lever.co'],
            cities: ['Brno'],
            groupDataBi: true,
            leverBoards: [{ site: 'fixture', company: 'Fixture', region: 'global' }],
        });
        await import('../src/main.js');
        expect(mock.created).toBe(1);
        expect(io.data.mock.calls[0][0][0]).not.toHaveProperty('descriptionText');
        expect(io.seen).toHaveBeenCalledExactlyOnceWith('SEEN_JOB_IDS', fault ? [] : [url]);
        checkBody(mock.saved, long + '\n\nSkills\n• SQL\n\nBenefits.\n\nSalary.');
        if (fault) expect(io.warn).toHaveBeenCalledWith(expect.stringContaining('review'));
        if (fault === 'lost response')
            expect(
                mock.requests.filter((s) => s === 'PATCH /v1/blocks/' + toggle + '/children'),
            ).toHaveLength(1);
    },
);

test('the existing 429 retry appends only the missing batch once', async () => {
    const mock = endpoint('rate limit');
    const result = await pushToNotion([{ ...offer, descriptionText: long }], 'synthetic', 'fixture');
    expect(result.failed).toBe(0);
    expect(mock.created).toBe(1);
    expect(mock.requests.filter((s) => s === 'PATCH /v1/blocks/' + toggle + '/children')).toHaveLength(2);
    checkBody(mock.saved, long);
});

function configureLookup() {
    vi.stubEnv('NOTION_TOKEN', 'synthetic');
    vi.stubEnv('notion_database_id', 'fixture');
    io.input.mockReturnValue({
        sources: ['lever.co'], cities: ['Brno'], groupDataBi: true,
        leverBoards: [{ site: 'fixture', company: 'Fixture', region: 'global' }],
    });
}

test.each([
    ['no cursor', { has_more: true, next_cursor: null }],
    ['blank cursor', { has_more: true, next_cursor: ' ' }],
    ['non-string cursor', { has_more: true, next_cursor: 17 }],
    ['missing completion flag', {}],
    ['cursor on a final page', { has_more: false, next_cursor: 'private-cursor' }],
    ['invalid results', { results: {}, has_more: false }],
])('Actor stops before collecting on incomplete Notion URL lookup: %s', async (_label, fields) => {
    configureLookup();
    const fetcher = vi.fn(async () => Response.json({ results: [], has_more: false }));
    // A finite second response also prevents an unguarded cursor loop in the baseline.
    fetcher.mockImplementationOnce(async () => Response.json({ results: [], ...fields }));
    vi.stubGlobal('fetch', withDatabaseSchema(fetcher));
    await expect(import('../src/main.js')).rejects.toThrow('Invalid Notion database pagination');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(io.data).not.toHaveBeenCalled();
    expect(io.seen).not.toHaveBeenCalled();
});

test('Actor detects a cycle in Notion cursors without logging their values', async () => {
    configureLookup();
    const cursors = ['private-a', 'private-b', 'private-a'];
    const requests: string[] = [];
    vi.stubGlobal('fetch', withDatabaseSchema(async (input: string) => {
        requests.push(input);
        const next = cursors.shift();
        return Response.json({ results: [], has_more: !!next, next_cursor: next ?? null });
    }));
    await expect(import('../src/main.js')).rejects.toThrow('Invalid Notion database pagination');
    expect(requests).toEqual(Array(3).fill('https://api.notion.com/v1/databases/fixture/query'));
    expect(JSON.stringify(io.warn.mock.calls)).not.toContain('private-');
    expect(io.data).not.toHaveBeenCalled();
    expect(io.seen).not.toHaveBeenCalled();
});

test('a later URL page prevents a duplicate even after an empty first page', async () => {
    configureLookup();
    const mock = endpoint();
    const original = globalThis.fetch;
    const queries: unknown[] = [];
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
        if (!input.endsWith('/query')) return original(input, init);
        queries.push(JSON.parse(String(init.body)));
        return Response.json(queries.length === 1
            ? { results: [], has_more: true, next_cursor: 'opaque+token/=' }
            : { results: [{ id: page, properties: { URL: { url } } }], has_more: false, next_cursor: null });
    });
    await import('../src/main.js');
    expect(queries).toEqual([{ page_size: 100 }, { page_size: 100, start_cursor: 'opaque+token/=' }]);
    expect(mock.created).toBe(0);
    expect(io.data).not.toHaveBeenCalled();
});

test.each([{}, { has_more: false, next_cursor: 'unexpected' }])(
    'opt-in backfill requires a confirmed empty page before appending: %j', async fields => {
        const calls: string[] = [];
        vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
            calls.push(String(init.method));
            return Response.json({ results: [], ...fields });
        });
        expect(await backfillDescription({ ...offer, descriptionText: long }, page, 'synthetic')).toBe('failed');
        expect(calls).toEqual(['GET']);
        expect(io.warn).toHaveBeenCalledWith(expect.stringContaining('review'));
    },
);

test('Actor reports a contradictory final readback for review without replaying the append', async () => {
    configureLookup();
    const mock = endpoint();
    const original = globalThis.fetch;
    vi.stubGlobal('fetch', withDatabaseSchema(async (input: string, init: RequestInit) => {
        const response = await original(input, init);
        if (init.method !== 'GET') return response;
        const data = await response.json();
        if (data.has_more === false) data.next_cursor = 'unexpected';
        return Response.json(data);
    }));
    await import('../src/main.js');
    expect(mock.created).toBe(1);
    expect(mock.requests.filter(s => s.startsWith('PATCH'))).toHaveLength(2);
    expect(io.seen).toHaveBeenCalledExactlyOnceWith('SEEN_JOB_IDS', []);
    expect(io.warn).toHaveBeenCalledWith(expect.stringContaining('review'));
});

test('Actor reports invalid lookup JSON without exposing the response body', async () => {
    configureLookup();
    vi.stubGlobal('fetch', withDatabaseSchema(async () => new Response('private-response-marker')));
    await expect(import('../src/main.js')).rejects.toThrow(/^Notion database query failed: unexpected_format$/);
    expect(io.data).not.toHaveBeenCalled();
    expect(io.seen).not.toHaveBeenCalled();
});

test('Actor retries the same lookup after a timeout and a dropped response body', async () => {
    configureLookup();
    const mock = endpoint();
    const original = globalThis.fetch;
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const signals = new Set<AbortSignal>();
    const queries: string[] = [];
    let notionCalls = 0;
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
        if (new URL(input).hostname === 'api.notion.com') {
            notionCalls++;
            if (init.signal) signals.add(init.signal);
        }
        if (input.endsWith('/query')) {
            queries.push(String(init.body));
            if (queries.length === 1) throw new DOMException('Timed out', 'TimeoutError');
            if (queries.length === 2) {
                return new Response(new ReadableStream({
                    start(controller) { controller.error(new TypeError('terminated')); },
                }));
            }
        }
        return original(input, init);
    });
    await import('../src/main.js');
    expect(queries).toEqual(Array(3).fill(JSON.stringify({ page_size: 100 })));
    expect(signals.size).toBe(notionCalls);
    for (const signal of signals) {
        const index = timeout.mock.results.findIndex(result => result.value === signal);
        expect(timeout.mock.calls[index]).toEqual([30000]);
    }
    expect(mock.created).toBe(1);
    expect(io.seen).toHaveBeenCalledExactlyOnceWith('SEEN_JOB_IDS', [url]);
});

test.each([500, 502, 503, 504])('readback recovers from HTTP %i without replaying writes', async status => {
    const mock = endpoint();
    const original = globalThis.fetch;
    const reads: string[] = [];
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
        if (init.method === 'GET') {
            reads.push(input);
            if (reads.length === 2) return new Response(null, { status });
            if (reads.length === 3) throw new TypeError('fetch failed');
        }
        return original(input, init);
    });
    const result = await pushToNotion([{ ...offer, descriptionText: long }], 'synthetic', 'fixture');
    expect(result.failed).toBe(0);
    expect(reads).toHaveLength(5);
    expect(reads.slice(1, 4)).toEqual(Array(3).fill(reads[1]));
    expect(mock.created).toBe(1);
    expect(mock.requests.filter(s => s.startsWith('PATCH'))).toHaveLength(2);
    checkBody(mock.saved, long);
});

test.each([[503, 3], [403, 1], [400, 1]])('lookup stops after bounded attempts for HTTP %i', async (status, attempts) => {
    configureLookup();
    const fetcher = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal('fetch', withDatabaseSchema(fetcher));
    await expect(import('../src/main.js')).rejects.toThrow('Notion database query failed: ' + status);
    expect(fetcher).toHaveBeenCalledTimes(attempts);
    expect(io.data).not.toHaveBeenCalled();
    expect(io.seen).not.toHaveBeenCalled();
});

test.each(['POST', 'PATCH'])('never replay an ambiguous %s after timeout or server error', async method => {
    for (const fault of ['timeout', 'server']) {
        const mock = endpoint();
        const original = globalThis.fetch;
        let attempts = 0;
        vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
            const response = await original(input, init);
            if (init.method !== method) return response;
            attempts++;
            if (fault === 'timeout') throw new DOMException('Timed out', 'TimeoutError');
            return new Response(null, { status: 503 });
        });
        const result = await pushToNotion([{ ...offer, descriptionText: long }], 'synthetic', 'fixture');
        expect(result).toEqual({ created: 0, failed: 1, written: [] });
        expect(attempts).toBe(1);
        expect(mock.created).toBe(1);
    }
});

test('a page create has a 30 second deadline even without readback', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const create = vi.fn(async (_input: string, _init: RequestInit) => Response.json({ id: page }));
    vi.stubGlobal('fetch', create);
    expect((await pushToNotion([offer], 'synthetic', 'fixture')).created).toBe(1);
    expect(timeout).toHaveBeenCalledExactlyOnceWith(30000);
    expect(create.mock.calls[0][1].signal).toBe(timeout.mock.results[0].value);
});
