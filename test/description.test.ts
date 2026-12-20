import { describe, expect, it, vi, afterEach } from 'vitest';
import { buildDescriptionToggle, readFullDescription } from '../src/description.js';
import { pushToNotion } from '../src/notion.js';
import type { JobOffer } from '../src/types.js';

// Synthetic data only. Notion is stubbed; no network calls.
const FULL = 'Your role\n  Build data pipelines in Python.\n\n- Snowflake\n- dbt\nWe offer a fair salary and remote work, plus training budget for the whole team.';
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
    it('returns null when text is missing or incomplete (no toggle, no link)', () => {
        expect(buildDescriptionToggle(offer(null))).toBeNull();
        expect(buildDescriptionToggle(offer(CUT))).toBeNull();
    });

    it('builds a collapsed toggle labelled Job Description with paragraphs and a capture line', () => {
        const block = buildDescriptionToggle(offer(FULL)) as any;
        expect(block.type).toBe('toggle');
        expect(block.toggle.rich_text[0].text.content).toBe('Job Description');
        const texts = block.toggle.children.map((b: any) => b.paragraph.rich_text[0].text.content);
        expect(texts.join('')).toContain('  Build data pipelines');
        expect(texts.at(-1)).toBe('Captured: 2026-12-19T10:00:00.000Z');
    });
});

describe('pushToNotion', () => {
    it('creates one page with the toggle and no Job Description property, then links it', async () => {
        const calls: { url: string; method: string; body: any }[] = [];
        vi.stubGlobal('fetch', async (url: string, init: any) => {
            const body = init?.body ? JSON.parse(init.body) : undefined;
            calls.push({ url: String(url), method: init?.method ?? 'GET', body });
            if (String(url).endsWith('/pages') && init.method === 'POST') {
                return new Response(JSON.stringify({ id: '2a3b4c5d-0000-4000-8000-000000000001' }), { status: 200 });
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
        const patch = calls.find((c) => c.method === 'PATCH');
        expect(patch?.url).toContain('/pages/2a3b4c5d-0000-4000-8000-000000000001');
        expect(patch?.body.properties['Job Description'].url).toBe('https://www.notion.so/2a3b4c5d000040008000000000000001');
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

    it('retries the link once on a 500 without creating a second page', async () => {
        const calls: { method: string; url: string }[] = [];
        let patchAttempts = 0;
        vi.stubGlobal('fetch', async (url: string, init: any) => {
            calls.push({ method: init?.method ?? 'GET', url: String(url) });
            if (init?.method === 'POST') return new Response(JSON.stringify({ id: 'abc' }), { status: 200 });
            patchAttempts++;
            return new Response('{}', { status: patchAttempts === 1 ? 500 : 200 });
        });
        const result = await pushToNotion([offer(FULL)], 'test-token', 'db-id');
        expect(result.created).toBe(1);
        expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
        expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2);
    }, 20000);
});