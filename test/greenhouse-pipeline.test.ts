import { mockNotionReadback, notionFixtureSchema } from './fixtures/notion-readback.js';
import { expect, test, vi } from 'vitest';
const state = vi.hoisted(() => ({ dataset: [] as any[], requests: [] as any[], seen: [] as string[] }));
vi.mock('apify', () => ({
    Actor: {
        init: vi.fn(),
        openKeyValueStore: vi.fn(async () => ({ getValue: async () => [], setValue: async () => undefined })),
        exit: vi.fn(),
        getInput: vi.fn(async () => ({
            sources: ['greenhouse.io'],
            greenhouseBoards: [{ token: 'fixture', company: 'Fixture Co' }],
            groupDataBi: true,
            cities: ['Brno'],
            maxItemsPerSource: 5,
            notionDatabaseId: 'fixture-db',
        })),
        getValue: vi.fn(async () => []),
        setValue: vi.fn(async (_key: string, ids: string[]) => {
            state.seen = ids;
        }),
        pushData: vi.fn(async (x: any[]) => state.dataset.push(...x)),
    },
    log: { info: vi.fn(), warning: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('node:dns/promises', () => ({
    Resolver: class {
        async resolve4() {
            return [];
        }
        async resolve6() {
            return [];
        }
    },
}));
const api = 'https://boards-api.greenhouse.io/v1/boards/fixture/jobs?content=true';
const url = (n: number) => 'https://job-boards.eu.greenhouse.io/fixture/jobs/' + n;
const row = (n: number, title: string, city: string, office?: string) => ({
    id: n,
    internal_job_id: 100 + n,
    title,
    location: { name: city },
    offices: office ? [{ location: office }] : [],
    absolute_url: url(n),
    content:
        '&lt;p&gt;Complete introduction.&lt;/p&gt;&lt;h2&gt;Requirements&lt;/h2&gt;&lt;ul&gt;&lt;li&gt;SQL and Python&lt;/li&gt;&lt;/ul&gt;&lt;p&gt;Closing details.&lt;/p&gt;',
});
const FULL = 'Complete introduction.\nRequirements\n• SQL and Python\n\nClosing details.';
test('actual Actor entry point: multi-location Brno accepted, foreign-only and Prague-only dropped, full text in Notion only', async () => {
    const notion = mockNotionReadback(state.requests, {
        ...notionFixtureSchema,
        Source: { type: 'rich_text' },
    });
    vi.stubEnv('NOTION_TOKEN', 'fixture-token');
    vi.stubEnv('notion_database_id', 'fixture-db');
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string, init: any) => {
            const u = String(input);
            if (u === api) {
                const jobs = [
                    row(1, 'Data Engineer', 'Bratislava', 'Brno, Czechia'),
                    row(1, 'Data Engineer', 'Bratislava', 'Brno, Czechia'),
                    row(2, 'Data Engineer', 'Praha'),
                    row(3, 'Data Engineer', 'Bratislava'),
                    row(4, 'Sales Assistant', 'Brno'),
                ];
                return new Response(JSON.stringify({ jobs, meta: { total: jobs.length } }), {
                    headers: { 'content-type': 'application/json' },
                });
            }
            if (u.startsWith('https://api.notion.com/v1/')) return notion(u, init);
            throw Error('unexpected network URL');
        }),
    );
    try {
        await import('../src/main.js');
        expect(state.dataset).toHaveLength(1);
        expect(state.dataset[0]).not.toHaveProperty('descriptionText');
        expect(state.dataset[0].url).toBe(url(1));
        const create = state.requests.find((x) => x.u.endsWith('/pages')).body;
        const content = create.children[0].toggle.children;
        expect(content[0].paragraph.rich_text[0].text.content).toBe(FULL);
        expect(content[1].paragraph.rich_text[1].text.link.url).toBe(url(1));
        expect(create.properties.Location.rich_text[0].text.content).toBe('Bratislava / Brno, Czechia');
        expect(state.seen).toEqual([url(1)]);
    } finally {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    }
});
