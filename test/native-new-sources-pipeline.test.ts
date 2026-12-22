import { mockNotionReadback } from './fixtures/notion-readback.js';
import { expect, test, vi } from 'vitest';
const state = vi.hoisted(() => ({ dataset: [] as any[], requests: [] as any[] }));
vi.mock('apify', () => ({
    Actor: {
        init: vi.fn(),
        openKeyValueStore: vi.fn(async () => ({ getValue: async () => [], setValue: async () => undefined })),
        exit: vi.fn(),
        getInput: vi.fn(async () => ({
            sources: ['itjobs.cz', 'manpowerit.cz'],
            groupDataBi: true,
            cities: ['Brno'],
            maxItemsPerSource: 2,
            notionDatabaseId: 'fixture-db',
        })),
        getValue: vi.fn(async () => []),
        setValue: vi.fn(async () => {}),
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
const itBase = 'https://www.itjobs.cz/cz/volna-mista-v-it/';
const manBase = 'https://www.manpowerit.cz/hledam-praci/';
const manUrl = (i: number) => manBase + 'detail-pozice/?id_position=' + i;
const response = (body: string, mime = 'text/html') =>
    new Response(body, { headers: { 'content-type': mime } });
test('Actor pipeline: shared Brno/keyword selection, IDs, 2 genuine query jobs, complete mocked Notion text, metadata-only dataset', async () => {
    const notion = mockNotionReadback(state.requests);
    vi.stubEnv('NOTION_TOKEN', 'fixture-token');
    vi.stubEnv('notion_database_id', 'fixture-db');
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string, init: any) => {
            const u = String(input);
            if (u === 'https://www.itjobs.cz/cz/rss/')
                return response(
                    '<rss><channel><title>ITjobs.cz</title>' +
                        [1, 2]
                            .map(
                                (n) =>
                                    `<item><title>Data Analyst</title><link>${itBase}${n}/</link><guid>${n}</guid></item>`,
                            )
                            .join('') +
                        '</channel></rss>',
                    'application/rss+xml',
                );
            if (u.startsWith(itBase)) {
                const n = Number(u.match(/(\d+)\/$/)?.[1]);
                return response(
                    `<div id="job-refnum"><strong>${n}</strong></div><h1><span>Data Analyst</span></h1><div class="job-texts"><h2>Popis</h2><p>Work intro.</p></div><div class="job-texts"><h2>Požadavky</h2><p>SQL.</p></div><div class="job-texts"><h2>Nabídka</h2><p>Complete benefits.</p></div><table class="nostyle"><tr><td>Lokalita</td><td>${n === 1 ? 'Praha' : 'Brno'}</td></tr></table>`,
                );
            }
            if (u === manBase)
                return response(
                    '<main><article><p>Nalezeno 3 pracovních nabídek</p>' +
                        [11, 12, 13]
                            .map(
                                (n) =>
                                    `<div class="vacancies-list-item"><h2><a href="${manUrl(n)}">${n === 13 ? 'Sales assistant' : 'Data Engineer ' + n}</a></h2></div>`,
                            )
                            .join('') +
                        '</article></main>',
                );
            if (u.startsWith(manBase + 'detail-pozice/')) {
                const n = Number(new URL(u).searchParams.get('id_position'));
                return response(
                    `<main><article><h2 class="profile-title">${n === 13 ? 'Sales assistant' : 'Data Engineer ' + n}</h2><p class="profile-reference"><a href="/hledam-praci/reakce/?id_position=${n}">Apply</a></p><div class="profile-responsibilities"><p>Full work, requirements and benefits.</p></div><div class="profile-location-wrapper"><li>Brno</li></div></article></main>`,
                );
            }
            if (u.startsWith('https://api.notion.com/v1/')) return notion(u, init);
            throw Error('Unexpected network request: ' + u);
        }),
    );
    try {
        await import('../src/main.js');
        expect(state.dataset).toHaveLength(3);
        expect(new Set(state.dataset.map((x) => x.id)).size).toBe(3);
        for (const row of state.dataset) expect(row).not.toHaveProperty('descriptionText');
        const writes = state.requests.filter((x) => x.u.endsWith('/pages'));
        expect(writes).toHaveLength(3);
        for (const write of writes) {
            const c = write.body.children[0].toggle.children;
            expect(c[0].paragraph.rich_text[0].text.content).toMatch(
                /Complete benefits|Full work, requirements and benefits/,
            );
            expect(c[1].paragraph.rich_text[1].text.link.url).toMatch(/itjobs\.cz|manpowerit\.cz/);
        }
    } finally {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    }
}, 10000); // Allow the real 350 ms spacing for preflight and three verified mock writes.
