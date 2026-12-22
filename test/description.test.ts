import { describe, expect, it, vi, afterEach } from 'vitest';
import { buildDescriptionToggle, readFullDescription } from '../src/description.js';
import { pushToNotion, backfillDescription } from '../src/notion.js';
import type { JobOffer } from '../src/types.js';

// Synthetic data only. Notion is stubbed; no network calls.
const FULL =
    'Your role\n  Build data pipelines in Python.\n\n- Snowflake\n- dbt\nWe offer a fair salary and remote work, plus training budget for the whole team.';
const CUT = 'Your role Build data pipelines in Python and help the team with ...';

function offer(descriptionText: string | null): JobOffer {
    return {
        id: 'jobs.cz:42',
        title: 'Data Engineer',
        company: 'Fixture Co',
        location: 'Praha',
        salary: null,
        url: 'https://www.jobs.cz/rpd/42/',
        source: 'jobs.cz',
        query: 'data engineer',
        scrapedAt: '2026-12-19T10:00:00.000Z',
        descriptionText,
    } as JobOffer;
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('readFullDescription', () => {
    it('returns null when the field is missing', () => {
        expect(readFullDescription({})).toBeNull();
    });

    it('returns null for a cut-off preview or a truncation flag', () => {
        expect(readFullDescription({ description_text: CUT })).toBeNull();
        expect(readFullDescription({ description_text: FULL, isTruncated: true })).toBeNull();
    });

    it('keeps line breaks and indentation', () => {
        expect(readFullDescription({ description_text: FULL })).toBe(FULL);
    });
});

describe('buildDescriptionToggle', () => {
    it('returns null when text is missing and labels a genuine incomplete text', () => {
        expect(buildDescriptionToggle(offer(null))).toBeNull();
        const partial = buildDescriptionToggle(offer(CUT));
        expect(JSON.stringify(partial)).toContain('Incomplete job description');
        expect(JSON.stringify(partial)).toContain(CUT);
    });

    it('builds a collapsed toggle labelled Job Description with paragraphs and original URL at the end', () => {
        const block = buildDescriptionToggle(offer(FULL)) as any;
        expect(block.type).toBe('toggle');
        expect(block.toggle.rich_text[0].text.content).toBe('Job Description');
        const texts = block.toggle.children.map((b: any) => b.paragraph.rich_text[0].text.content);
        expect(texts.join('')).toContain('  Build data pipelines');
        expect(texts.at(-1)).toBe('Original URL: ');
    });
});

describe('pushToNotion', () => {
    it('writes offers from different sources with the source name as text', async () => {
        const creates: any[] = [];
        vi.stubGlobal('fetch', async (_url: string, init: any) => {
            creates.push(JSON.parse(init.body));
            return new Response(JSON.stringify({ id: `page-${creates.length}` }), { status: 200 });
        });
        const linkedin = {
            ...offer(null),
            id: 'linkedin.com:456',
            source: 'linkedin.com' as const,
            title: 'Data Analyst',
            url: 'https://www.linkedin.com/jobs/view/456',
        };

        const result = await pushToNotion([offer(null), linkedin], 'test-token', 'db-id');

        expect(result.created).toBe(2);
        expect(result.failed).toBe(0);
        expect(creates.map((body) => body.properties.Source.rich_text[0].text.content))
            .toEqual(['jobs.cz', 'linkedin.com']);
    }, 20000);

    it('continues writing later offers when one create request fails', async () => {
        let attempts = 0;
        vi.stubGlobal('fetch', async () => {
            attempts++;
            if (attempts === 1) throw new Error('temporary connection failure');
            return new Response(JSON.stringify({ id: 'page-2' }), { status: 200 });
        });
        const linkedin = {
            ...offer(null),
            id: 'linkedin.com:456',
            source: 'linkedin.com' as const,
            title: 'Data Analyst',
            url: 'https://www.linkedin.com/jobs/view/456',
        };

        const result = await pushToNotion([offer(null), linkedin], 'test-token', 'db-id');

        expect(attempts).toBe(2);
        expect(result.created).toBe(1);
        expect(result.failed).toBe(1);
        expect(result.written).toEqual([linkedin]);
    }, 20000);

    it('creates one page with the toggle and no separate Job Description property or patch', async () => {
        const calls: { url: string; method: string; body: any }[] = [];
        vi.stubGlobal('fetch', async (url: string, init: any) => {
            const body = init?.body ? JSON.parse(init.body) : undefined;
            calls.push({ url: String(url), method: init?.method ?? 'GET', body });
            if (String(url).endsWith('/pages') && init.method === 'POST') {
                return new Response(JSON.stringify({ id: '2a3b4c5d-0000-4000-8000-000000000001' }), {
                    status: 200,
                });
            }
            return new Response('{}', { status: 200 });
        });
        const result = await pushToNotion([offer(FULL)], 'test-token', 'db-id');
        expect(result.created).toBe(1);
        expect(result.failed).toBe(0);
        const create = calls.filter((c) => c.method === 'POST');
        expect(create).toHaveLength(1);
        expect(create[0].body.children).toHaveLength(1);
        expect(create[0].body.properties['Job Description']).toBeUndefined();
        expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
    }, 20000);

    it('omits children when text is missing and sends no link request', async () => {
        const calls: string[] = [];
        vi.stubGlobal('fetch', async (url: string, init: any) => {
            calls.push(init?.method ?? 'GET');
            return new Response(JSON.stringify({ id: 'abc' }), { status: 200 });
        });
        await pushToNotion([offer(null)], 'test-token', 'db-id');
        expect(calls).toEqual(['POST']);
    }, 20000);

    it('backfills an empty existing page, verifies child text, and does not duplicate on a later pass', async () => {
        const page = '2a3b4c5d-0000-4000-8000-000000000001';
        const block = '2a3b4c5d-0000-4000-8000-000000000002';
        let saved: any[] = [];
        let patches = 0;
        vi.stubGlobal('fetch', async (url: string, init: any) => {
            if (init.method === 'PATCH') {
                expect(url).toContain('/blocks/' + page + '/children');
                const body = JSON.parse(init.body);
                expect(body.properties).toBeUndefined();
                saved = body.children;
                patches++;
                return new Response(JSON.stringify({ results: [{ id: block, type: 'toggle' }] }));
            }
            expect(init.method).toBe('GET');
            return new Response(
                JSON.stringify({
                    results: url.includes(block) ? saved[0].toggle.children : saved,
                    has_more: false,
                }),
            );
        });
        expect(await backfillDescription(offer(FULL), page, 'fixture')).toBe('written');
        expect(await backfillDescription(offer(FULL), page, 'fixture')).toBe('nonempty');
        expect(patches).toBe(1);
    }, 20000);
    it('preserves pre-existing manual notes, and leaves missing text alone', async () => {
        const fetcher = vi.fn(
            async () => new Response(JSON.stringify({ results: [{ type: 'paragraph' }], has_more: false })),
        );
        vi.stubGlobal('fetch', fetcher);
        const page = '2a3b4c5d-0000-4000-8000-000000000001';
        expect(await backfillDescription(offer(null), page, 'fixture')).toBe('missing');
        expect(await backfillDescription(offer(FULL), page, 'fixture')).toBe('nonempty');
        expect(fetcher).toHaveBeenCalledTimes(1);
    }, 20000);
});
