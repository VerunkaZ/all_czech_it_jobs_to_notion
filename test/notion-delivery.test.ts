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
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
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
    });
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
