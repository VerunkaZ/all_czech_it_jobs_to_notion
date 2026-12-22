import { mockNotionReadback } from './fixtures/notion-readback.js';
import { expect, test, vi } from 'vitest';
import type { IncomingMessage } from 'node:http';

const state = vi.hoisted(() => ({
    dataset: [] as unknown[],
    requests: [] as { u: string; body: unknown }[],
    detailRequests: [] as string[],
}));
vi.mock('apify', () => ({
    Actor: {
        init: vi.fn(),
        exit: vi.fn(),
        getInput: vi.fn(async () => ({
            sources: ['getjob.cz'],
            cities: ['Brno'],
            searchQueries: ['data engineer'],
            maxItemsPerSource: 1,
            notionDatabaseId: 'fixture-db',
        })),
        openKeyValueStore: vi.fn(async () => ({ getValue: async () => [], setValue: async () => undefined })),
        getValue: vi.fn(async () => []),
        setValue: vi.fn(async () => undefined),
        pushData: vi.fn(async (rows: unknown[]) => state.dataset.push(...rows)),
    },
    log: { info: vi.fn(), warning: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('node:dns/promises', () => ({
    Resolver: class {
        async resolve4() {
            return ['93.184.216.34'];
        }
        async resolve6() {
            return [];
        }
    },
}));
const original = 'https://getjob.cz/prace/data-engineer-brno';
const destination = 'https://careers.example.com/fixture-role';
const fullText = 'Full job responsibilities, requirements and benefits for the fictional role.';
vi.mock('node:https', async () => {
    const { EventEmitter } = await import('node:events');
    return {
        request: (url: URL, _options: unknown, callback: (response: IncomingMessage) => void) => {
            const req = new EventEmitter() as EventEmitter & { end: () => void };
            req.end = () =>
                queueMicrotask(() => {
                    state.detailRequests.push(url.href);
                    const res = new EventEmitter() as EventEmitter & {
                        statusCode: number;
                        headers: Record<string, string>;
                        destroy: () => void;
                    };
                    res.destroy = () => undefined;
                    if (url.href === original) {
                        res.statusCode = 302;
                        res.headers = { location: destination };
                        callback(res as unknown as IncomingMessage);
                    } else if (url.href === destination) {
                        res.statusCode = 200;
                        res.headers = { 'content-type': 'text/html' };
                        callback(res as unknown as IncomingMessage);
                        res.emit(
                            'data',
                            Buffer.from(
                                `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Data Engineer', description: `<p>${fullText}</p>` })}</script>`,
                            ),
                        );
                        res.emit('end');
                    } else req.emit('error', Error('Unapproved mock detail request'));
                });
            return req;
        },
    };
});
function row(id: string, location: string, kind = 'vlastni') {
    return {
        id,
        slug: id,
        title: 'Data Engineer',
        location,
        company: 'Fixture',
        zdroj: { kind },
        tags: ['data engineer'],
    };
}
test('GetJob native board, city filter before cap, one employer redirect and verified Notion body', async () => {
    const notion = mockNotionReadback(state.requests);
    vi.stubEnv('NOTION_TOKEN', 'fixture-token');
    vi.stubEnv('notion_database_id', 'fixture-db');
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string, init: RequestInit) => {
            const u = String(input);
            if (u.startsWith('https://getjob.cz/api/jobs/board?'))
                return Response.json({
                    nabidky: [
                        row('aggregated-brno', 'Brno', 'prevzata'),
                        row('data-engineer-praha', 'Praha'),
                        row('data-engineer-brno', 'Brno'),
                    ],
                    ma_dalsi: false,
                });
            if (u.startsWith('https://api.notion.com/v1/')) return notion(u, init);
            throw new Error('Unapproved mock request');
        }),
    );
    try {
        await import('../src/main.js');
        expect(state.detailRequests).toEqual([original, destination]);
        expect(state.dataset).toHaveLength(1);
        expect(state.dataset[0]).toMatchObject({
            url: original,
            resolvedUrl: destination,
            source: 'getjob.cz',
            descriptionState: 'complete',
        });
        expect(state.dataset[0]).not.toHaveProperty('descriptionText');
        const create = state.requests.find((row) => row.u.endsWith('/pages'))?.body;
        expect(create).toMatchObject({
            properties: { Source: { select: { name: 'getjob.cz' } } },
            children: [
                {
                    toggle: {
                        children: [
                            { paragraph: { rich_text: [{ text: { content: fullText } }] } },
                            { paragraph: { rich_text: [{}, { text: { link: { url: original } } }] } },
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
