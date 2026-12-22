import { notionFixtureSchema } from './fixtures/notion-readback.js';
import { afterEach, expect, test, vi } from 'vitest';
import type { JobOffer } from '../src/types.js';
const m = vi.hoisted(() => ({
    pending: [] as unknown[],
    seen: [] as string[],
    dataset: [] as unknown[],
    offers: [] as JobOffer[],
    sources: ['startupjobs.cz'] as JobOffer['source'][],
    upgraded: false,
    open: vi.fn(),
    persisted: vi.fn(),
    logs: vi.fn(),
}));
vi.mock('apify', () => ({
    Actor: {
        init: vi.fn(),
        exit: vi.fn(),
        getInput: vi.fn(async () => ({
            sources: m.sources,
            cities: ['Brno'],
            groupDataBi: true,
            maxItemsPerSource: 5,
            notionDatabaseId: 'fixture-db',
            descriptionBackfill: false,
        })),
        getValue: vi.fn(async () => m.seen),
        setValue: vi.fn(async (_key: string, x: string[]) => {
            m.seen = x;
        }),
        pushData: vi.fn(async (x: unknown[]) => {
            m.dataset.push(...x);
        }),
        openKeyValueStore: m.open,
    },
    log: { info: m.logs, warning: vi.fn() },
}));
vi.mock('../src/sources.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/sources.js')>();
    return {
        ...actual,
        runStartupJobs: vi.fn(async () => m.offers.filter((offer) => offer.source === 'startupjobs.cz')),
        runJobsCz: vi.fn(async () => m.offers.filter((offer) => offer.source === 'jobs.cz')),
        enrichOffersForNotion: vi.fn(async (offers: JobOffer[]) =>
            offers.map((offer) =>
                m.upgraded
                    ? {
                          ...offer,
                          descriptionText: 'Complete verified text for ' + offer.id,
                          descriptionState: 'complete',
                      }
                    : offer,
            ),
        ),
    };
});
afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});
const offer = (id: string, text: string | null, state: JobOffer['descriptionState']): JobOffer => ({
    id,
    source: 'startupjobs.cz',
    url: 'https://example.invalid/job/' + id,
    title: 'Data Engineer',
    company: 'Fixture',
    location: 'Brno',
    salary: null,
    query: 'data engineer',
    scrapedAt: '2026-01-01T00:00:00Z',
    descriptionText: text,
    descriptionState: state,
});
function notion() {
    type FixtureBlock = {
        id: string;
        type: string;
        toggle?: { rich_text: unknown[]; children?: FixtureBlock[] };
        paragraph?: unknown;
        archived?: boolean;
    };
    const pages = new Map<string, { url: string; children: FixtureBlock[] }>();
    const blocks = new Map<string, FixtureBlock>();
    let next = 1;
    const id = () => `2a3b4c5d-0000-4000-8000-${String(next++).padStart(12, '0')}`;
    const add = (raw: FixtureBlock) => {
        const b = { ...raw, id: id() };
        blocks.set(b.id, b);
        if (b.toggle?.children) b.toggle.children = b.toggle.children.map(add);
        return b;
    };
    let creates = 0;
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
        const u = new URL(String(input)),
            method = init.method ?? 'GET',
            body = init.body ? JSON.parse(String(init.body)) : undefined;
        const respond = (x: unknown) => new Response(JSON.stringify(x));
        if (u.pathname.endsWith('/databases/fixture-db') && method === 'GET')
            return respond({
                properties: {
                    ...notionFixtureSchema,
                    Source: { type: 'select' },
                    'Application Status': { type: 'select' },
                    'Listing Status': { type: 'select' },
                    'Job Description': { type: 'url' },
                },
            });
        if (u.pathname.endsWith('/query'))
            return respond({
                results: [...pages].map(([page, item]) => ({
                    id: page,
                    properties: { URL: { url: item.url } },
                })),
                has_more: false,
            });
        if (u.pathname === '/v1/pages' && method === 'POST') {
            if (
                !['startupjobs.cz', 'jobs.cz'].includes(body.properties.Source?.select?.name) ||
                body.properties['Application Status'] ||
                body.properties['Listing Status'] ||
                body.properties['Job Description']
            )
                return new Response('{}', { status: 400 });
            const page = id();
            creates++;
            pages.set(page, { url: body.properties.URL.url, children: (body.children ?? []).map(add) });
            return respond({ id: page });
        }
        const match = u.pathname.match(/^\/v1\/blocks\/([^/]+)(\/children)?$/);
        if (match) {
            const [, key, children] = match;
            if (children) {
                const list = pages.get(key)?.children ?? blocks.get(key)?.toggle?.children;
                if (!list) throw Error('missing mock block');
                if (method === 'GET')
                    return respond({ results: list.filter((x) => !x.archived), has_more: false });
                if (method === 'PATCH') {
                    const added = body.children.map(add);
                    list.push(...added);
                    return respond({ results: added });
                }
            }
            if (method === 'DELETE') {
                blocks.get(key)!.archived = true;
                return respond({ id: key, archived: true });
            }
        }
        throw Error('unapproved network');
    });
    return { pages, creates: () => creates };
}

test('partial pages are visible immediately, missing text stays pending, and next run backfills same card without rediscovery', async () => {
    vi.stubEnv('NOTION_TOKEN', 'fixture-token');
    vi.stubEnv('notion_database_id', 'fixture-db');
    const stored = new Map<string, unknown>();
    m.open.mockResolvedValue({
        getValue: async (key: string) => stored.get(key),
        setValue: async (key: string, value: unknown[]) => {
            stored.set(key, structuredClone(value));
            if (key === 'ENTRIES') {
                m.persisted(value);
                m.pending = structuredClone(value);
            }
        },
    });
    m.offers = [offer('partial', 'Real fragment...', 'partial'), offer('missing', null, 'missing')];
    const n = notion();
    await import('../src/main.js');
    expect(n.creates()).toBe(1);
    const quality = m.logs.mock.calls
        .map(([line]) => line as string)
        .find((line) => line.startsWith('SOURCE_QUALITY startupjobs.cz: '))!;
    expect(JSON.parse(quality.split(': ').slice(1).join(': '))).toMatchObject({
        written: 1,
        partialVerified: 1,
        completeVerified: 0,
        missing: 1,
    });
    const firstPage = [...n.pages.keys()][0];
    expect(JSON.stringify([...n.pages.values()])).toContain('Incomplete job description');
    expect(m.pending).toHaveLength(2);
    expect(JSON.stringify(m.pending)).not.toContain('Real fragment');
    expect(JSON.stringify(m.dataset)).not.toContain('Real fragment');
    expect(m.seen).toHaveLength(0);
    vi.resetModules();
    m.offers = [];
    await import('../src/main.js');
    expect(n.creates()).toBe(1);
    expect(m.pending).toHaveLength(2);
    expect(JSON.stringify([...n.pages.values()])).toContain('Real fragment...');
    vi.resetModules();
    m.upgraded = true;
    await import('../src/main.js');
    expect(n.creates()).toBe(2);
    const first = n.pages.get(firstPage)!;
    expect(first.children.filter((b) => !b.archived)).toHaveLength(1);
    expect(JSON.stringify(first.children.filter((b) => !b.archived))).toContain(
        'Complete verified text for partial',
    );
    expect(m.pending).toHaveLength(0);
    expect(m.seen).toContain('partial');
    expect(m.seen).toContain('missing');
}, 30000);

test('a verified redirected vacancy is not duplicated across distinct run stores, but a deleted Notion page is not treated as present', async () => {
    vi.resetModules();
    vi.stubEnv('NOTION_TOKEN', 'fixture-token');
    vi.stubEnv('notion_database_id', 'fixture-db');
    m.upgraded = false;
    m.sources = ['startupjobs.cz', 'jobs.cz'];
    m.seen = [];
    m.pending = [];
    m.dataset = [];
    const stored = new Map<string, unknown>();
    m.open.mockResolvedValue({
        getValue: async (key: string) => stored.get(key),
        setValue: async (key: string, value: unknown) => stored.set(key, structuredClone(value)),
    });
    const resolvedUrl = 'https://careers.example.com/unique-vacancy';
    m.offers = [{ ...offer('portal-one', 'Full role text.', 'complete'), resolvedUrl }];
    const n = notion();
    await import('../src/main.js');
    expect(n.creates()).toBe(1);
    const first = [...n.pages.keys()][0];
    // A hosted Actor run has a new default key-value store, while named storage persists.
    vi.resetModules();
    m.seen = [];
    m.offers = [{ ...offer('portal-two', 'Full role text.', 'complete'), source: 'jobs.cz', resolvedUrl }];
    await import('../src/main.js');
    expect(n.creates()).toBe(1);
    expect([...n.pages.keys()]).toEqual([first]);
    expect(JSON.stringify([...stored.values()])).not.toContain('Full role text.');
    // Do not suppress a vacancy forever after the operator removes its page.
    n.pages.delete(first);
    vi.resetModules();
    m.seen = [];
    m.offers = [{ ...offer('portal-three', 'Full role text.', 'complete'), source: 'jobs.cz', resolvedUrl }];
    await import('../src/main.js');
    expect(n.creates()).toBe(2);
    expect(n.pages.size).toBe(1);
}, 30000);
