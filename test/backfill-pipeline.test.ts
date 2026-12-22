import { notionFixtureSchema } from './fixtures/notion-readback.js';
import { expect, test, vi } from 'vitest';
const state = vi.hoisted(() => ({ dataset: [] as any[], calls: [] as any[], seen: [] as string[] }));
const url = 'https://jobs.lever.co/fixture/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1';
const page = '2a3b4c5d-0000-4000-8000-000000000001';
const block = '2a3b4c5d-0000-4000-8000-000000000002';
vi.mock('apify', () => ({
    Actor: {
        init: vi.fn(),
        openKeyValueStore: vi.fn(async () => ({ getValue: async () => [], setValue: async () => undefined })),
        exit: vi.fn(),
        getInput: vi.fn(async () => ({
            sources: ['lever.co'],
            leverBoards: [{ site: 'fixture', company: 'Fixture Co', region: 'global' }],
            groupDataBi: true,
            cities: ['Brno'],
            maxItemsPerSource: 5,
            notionDatabaseId: 'fixture-db',
            descriptionBackfill: true,
        })),
        getValue: vi.fn(async () => [url]),
        setValue: vi.fn(async (_key: string, ids: string[]) => {
            state.seen = ids;
        }),
        pushData: vi.fn(async (x: any[]) => state.dataset.push(...x)),
    },
    log: { info: vi.fn(), warning: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
test('main repairs existing seen offer in the same page, with no dataset or status update', async () => {
    vi.stubEnv('NOTION_TOKEN', 'fixture-token');
    vi.stubEnv('notion_database_id', 'fixture-db');
    let saved: any[] = [];
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string, init: any) => {
            const u = String(input);
            const body = init.body ? JSON.parse(init.body) : undefined;
            state.calls.push({ u, method: init.method, body });
            if (u.startsWith('https://api.lever.co/'))
                return new Response(
                    JSON.stringify([
                        {
                            id: url.split('/').at(-1),
                            text: 'Data Engineer',
                            categories: { location: 'Brno' },
                            country: 'CZ',
                            hostedUrl: url,
                            lists: [],
                            descriptionPlain: 'Complete role description.\nRequirements and benefits.',
                        },
                    ]),
                    { headers: { 'content-type': 'application/json' } },
                );
            if (u.endsWith('/databases/fixture-db') && init.method === 'GET')
                return new Response(JSON.stringify({ properties: notionFixtureSchema }));
            if (u.endsWith('/query'))
                return new Response(
                    JSON.stringify({
                        results: [{ id: page, properties: { URL: { url } } }],
                        has_more: false,
                    }),
                );
            if (u.endsWith(`/blocks/${page}/children?page_size=100`))
                return new Response(JSON.stringify({ results: [], has_more: false }));
            if (u.endsWith(`/blocks/${page}/children`) && init.method === 'PATCH') {
                saved = body.children;
                return new Response(JSON.stringify({ results: [{ id: block, type: 'toggle' }] }));
            }
            if (u.endsWith(`/blocks/${block}/children?page_size=100`))
                return new Response(JSON.stringify({ results: saved[0].toggle.children, has_more: false }));
            throw Error('unapproved network');
        }),
    );
    try {
        await import('../src/main.js');
        expect(state.dataset).toHaveLength(0);
        expect(state.calls.filter((x) => x.u.endsWith('/pages'))).toHaveLength(0);
        const patch = state.calls.find((x) => x.method === 'PATCH');
        expect(patch.body.properties).toBeUndefined();
        expect(saved[0].toggle.children[0].paragraph.rich_text[0].text.content).toContain(
            'Complete role description',
        );
        expect(saved[0].toggle.children.at(-1).paragraph.rich_text[1].text.link.url).toBe(url);
    } finally {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    }
});
