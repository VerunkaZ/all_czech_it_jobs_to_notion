import { mockNotionReadback, notionFixtureSchema } from './fixtures/notion-readback.js';
import { expect, test, vi } from 'vitest';
const state = vi.hoisted(() => ({ dataset: [] as any[], requests: [] as any[], seen: [] as string[] }));
const board = { site: 'fixture', company: 'Fixture Co', region: 'global' };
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
const api = 'https://api.lever.co/v0/postings/fixture?mode=json&limit=50&skip=0';
const url = (n: number) => 'https://jobs.lever.co/fixture/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa' + n;
const row = (n: number, title: string, city: string) => ({
    id: url(n).split('/').at(-1),
    text: title,
    categories: { location: city },
    country: 'CZ',
    hostedUrl: url(n),
    description: '',
    descriptionPlain: '',
    lists: [
        { text: 'Role', content: '<li>Full responsibility</li>' },
        { text: 'Requirements', content: '<li>SQL and Python</li>' },
    ],
    additionalPlain: 'Closing details.',
});
const FULL = 'Role\n• Full responsibility\n\nRequirements\n• SQL and Python\n\nClosing details.';
test('actual Actor entry point: only Brno match, full list-only text plus URL in Notion, no description in Apify data', async () => {
    // Read-only production schema inspection found Source is Select, not rich text.
    // Synthetic response preserves the observed property names/types without any live IDs or data.
    const notion = mockNotionReadback(state.requests, {
        ...notionFixtureSchema,
        Source: { type: 'select' },
        'Application Status': { type: 'select' },
        'Listing Status': { type: 'select' },
        'Job Description': { type: 'url' },
    });
    vi.stubEnv('NOTION_TOKEN', 'fixture-token');
    vi.stubEnv('notion_database_id', 'fixture-db');
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string, init: any) => {
            const u = String(input);
            if (u === api)
                return new Response(
                    JSON.stringify([
                        row(1, 'Data Engineer', 'Brno'),
                        row(1, 'Data Engineer', 'Brno'),
                        row(2, 'Data Engineer', 'Praha'),
                        row(3, 'Sales Assistant', 'Brno'),
                    ]),
                    { headers: { 'content-type': 'application/json' } },
                );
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
        expect(create.properties.Source).toEqual({ select: { name: 'lever.co' } });
        expect(create.properties).not.toHaveProperty('Application Status');
        expect(create.properties).not.toHaveProperty('Listing Status');
        expect(create.properties).not.toHaveProperty('Job Description');
        const content = create.children[0].toggle.children;
        expect(content[0].paragraph.rich_text[0].text.content).toBe(FULL);
        expect(content[1].paragraph.rich_text[1].text.link.url).toBe(url(1));
        expect(create.properties.Company.rich_text[0].text.content).toBe(board.company);
        expect(state.seen).toEqual([url(1)]);
    } finally {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    }
});
