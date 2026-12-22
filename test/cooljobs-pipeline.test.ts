import { mockNotionReadback } from './fixtures/notion-readback.js';
import { expect, test, vi } from 'vitest';

const state = vi.hoisted(() => ({
    dataset: [] as unknown[],
    requests: [] as { u: string; body: unknown }[],
}));
vi.mock('apify', () => ({
    Actor: {
        init: vi.fn(),
        exit: vi.fn(),
        openKeyValueStore: vi.fn(async () => ({ getValue: async () => [], setValue: async () => undefined })),
        getInput: vi.fn(async () => ({
            sources: ['cooljobs.eu'],
            cities: ['Brno'],
            customKeywords: ['Data Engineer'],
            maxItemsPerSource: 2,
            notionDatabaseId: 'fixture-db',
        })),
        getValue: vi.fn(async () => []),
        setValue: vi.fn(async () => undefined),
        pushData: vi.fn(async (rows: unknown[]) => state.dataset.push(...rows)),
    },
    log: { info: vi.fn(), warning: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const base = 'https://www.cooljobs.eu';
const detail = (n: number) => `${base}/cz/data-engineer/${n}`;
const listing = [101, 102, 102, 103]
    .map(
        (n) =>
            `<content class="feed_item" data-code="p${n}"><h1>Data Engineer</h1><a href="${detail(n)}">detail</a></content>`,
    )
    .join('');
const description = 'Full responsibilities and requirements for the fixture vacancy.';
const response = (html: string) => new Response(html, { headers: { 'content-type': 'text/html' } });

test('CoolJobs applies the common city filter before the source limit and writes the full detail to Notion', async () => {
    const notion = mockNotionReadback(state.requests);
    vi.stubEnv('NOTION_TOKEN', 'fixture-token');
    vi.stubEnv('notion_database_id', 'fixture-db');
    const fetch = vi.fn(async (input: string, init: RequestInit) => {
        const u = String(input);
        if (u === base + '/cz') return response(listing);
        if (u.startsWith(base + '/cz/data-engineer/')) {
            const n = Number(u.split('/').at(-1));
            const city = n === 101 ? 'Praha' : 'Brno';
            return response(
                `<main><h1>Data Engineer (${n})</h1><div class="field"><label>Místo</label><div>${city}</div></div><script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Data Engineer', description: `<p>${description}</p>` })}</script></main>`,
            );
        }
        if (u.startsWith('https://api.notion.com/v1/')) return notion(u, init);
        throw new Error('Unexpected mock request');
    });
    vi.stubGlobal('fetch', fetch);
    try {
        await import('../src/main.js');
        expect(state.dataset).toHaveLength(2);
        expect(state.dataset[1]).toMatchObject({ url: `${base}/103`, location: 'Brno' });
        expect(state.dataset[0]).toMatchObject({
            url: `${base}/102`,
            location: 'Brno',
            source: 'cooljobs.eu',
        });
        expect(state.dataset[0]).not.toHaveProperty('descriptionText');
        const create = state.requests.find((row) => row.u.endsWith('/pages'))?.body;
        expect(create).toMatchObject({
            properties: { Source: { select: { name: 'cooljobs.eu' } } },
            children: [
                {
                    toggle: {
                        children: [
                            { paragraph: { rich_text: [{ text: { content: description } }] } },
                            { paragraph: { rich_text: [{}, { text: { link: { url: `${base}/102` } } }] } },
                        ],
                    },
                },
            ],
        });
    } finally {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    }
});
