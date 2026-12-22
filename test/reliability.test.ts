import { afterEach, expect, test, vi } from 'vitest';
import { resolveInput } from '../src/input.js';
import { selectWithinRunBudget } from '../src/run-budget.js';
import { preflightNotionDatabase, loadExistingPages, pushToNotion } from '../src/notion.js';
import type { JobOffer } from '../src/types.js';

const offer = (id: string, source: JobOffer['source']): JobOffer => ({
    id,
    source,
    title: 'Data Engineer',
    company: 'Fixture',
    location: 'Brno',
    salary: null,
    url: 'https://example.invalid/job/' + id,
    query: '',
    scrapedAt: '2026-01-01T00:00:00Z',
    descriptionText: 'Complete role description.',
});
const schema = Object.fromEntries(
    Object.entries({
        Name: 'title',
        Company: 'rich_text',
        Location: 'rich_text',
        Salary: 'rich_text',
        Source: 'rich_text',
        URL: 'url',
        Query: 'rich_text',
        Scraped: 'date',
    }).map(([k, type]) => [k, { type }]),
);
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

test('applies one shared cap fairly across sources after validation and deduplication', () => {
    const offers = [
        offer('a', 'jobs.cz'),
        offer('b', 'jobs.cz'),
        offer('c', 'jobs.cz'),
        offer('d', 'mpsv.cz'),
        offer('e', 'mpsv.cz'),
        offer('f', 'lever.co'),
    ];
    expect(selectWithinRunBudget(offers, 4).map((x) => x.id)).toEqual(['a', 'd', 'f', 'b']);
    expect(selectWithinRunBudget(offers, 10)).toEqual(offers);
});
test('global budget default and explicit bounds come from the same validated schema', () => {
    expect(resolveInput({}).maxItemsPerRun).toBe(500);
    expect(resolveInput({ maxItemsPerRun: 2 }).maxItemsPerRun).toBe(2);
    for (const n of [0, 1001, 1.5, '5'])
        expect(() => resolveInput({ maxItemsPerRun: n })).toThrow('maxItemsPerRun');
});
test('Notion preflight rejects a missing or wrong target property without writing', async () => {
    const request = vi.fn(async () => json({ properties: { ...schema, URL: { type: 'rich_text' } } }));
    vi.stubGlobal('fetch', request);
    await expect(preflightNotionDatabase('fixture-token', 'fixture-db')).rejects.toThrow('URL');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[1]).toMatchObject({ method: 'GET', signal: expect.any(AbortSignal) });
});
test('Notion preflight accepts the documented table schema', async () => {
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => json({ properties: schema })),
    );
    await expect(preflightNotionDatabase('fixture-token', 'fixture-db')).resolves.toBe('rich_text');
});
test('read-only database query retries transient response and has a timeout signal', async () => {
    vi.useFakeTimers();
    const request = vi
        .fn()
        .mockResolvedValueOnce(json({}, 503))
        .mockResolvedValueOnce(json({ results: [], has_more: false }));
    vi.stubGlobal('fetch', request);
    const assertion = expect(loadExistingPages('fixture-token', 'fixture-db')).resolves.toEqual(new Map());
    await vi.runAllTimersAsync();
    await assertion;
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
});
test('ambiguous page-create response is not retried', async () => {
    vi.useFakeTimers();
    const request = vi.fn(async () => json({}, 503));
    vi.stubGlobal('fetch', request);
    const promise = pushToNotion([offer('a', 'jobs.cz')], 'fixture-token', 'fixture-db');
    await vi.runAllTimersAsync();
    const result = await promise;
    expect(result.created).toBe(0);
    expect(result.failed).toBe(1);
    expect(request).toHaveBeenCalledTimes(1);
});
test('oversized Retry-After stops instead of waiting indefinitely or retrying too early', async () => {
    vi.useFakeTimers();
    const request = vi.fn(
        async () => new Response('{}', { status: 429, headers: { 'retry-after': '3600' } }),
    );
    vi.stubGlobal('fetch', request);
    const promise = loadExistingPages('fixture-token', 'fixture-db').catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await promise).toBeInstanceOf(Error);
    expect(request).toHaveBeenCalledTimes(1);
});
test('malformed or repeated query cursor fails closed rather than returning an incomplete index', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => json({ results: [], has_more: true, next_cursor: null })),
    );
    const promise = loadExistingPages('fixture-token', 'fixture-db').catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await promise).toBeInstanceOf(Error);
});

test('source diagnostics identify actual failures without leaking URLs, secret tokens or provider bodies', async () => {
    const { safeSourceError } = await import('../src/discovery.js');
    expect(safeSourceError(new Error('HTTP 503 for https://example.invalid/job?token=fixture-secret'))).toBe(
        'HTTP 503',
    );
    expect(safeSourceError(new Error('Unrecognized ITjobs RSS'))).toBe('Unrecognized ITjobs RSS');
    expect(safeSourceError(new DOMException('secret detail', 'TimeoutError'))).toBe('TimeoutError');
    expect(safeSourceError(new Error('Unexpected raw response with fixture-secret'))).not.toContain(
        'fixture-secret',
    );
});
test('pending recovery is not starved by newer offers when the run budget fills', () => {
    const offers = [
        offer('new1', 'jobs.cz'),
        offer('new2', 'jobs.cz'),
        offer('old', 'jobs.cz'),
        offer('new3', 'mpsv.cz'),
    ];
    expect(selectWithinRunBudget(offers, 3, new Set(['old'])).map((x) => x.id)).toEqual([
        'old',
        'new3',
        'new1',
    ]);
});

test('read transport failure retries but a timed-out create is never resent', async () => {
    vi.useFakeTimers();
    const read = vi
        .fn()
        .mockRejectedValueOnce(new DOMException('fixture', 'TimeoutError'))
        .mockResolvedValueOnce(json({ results: [], has_more: false }));
    vi.stubGlobal('fetch', read);
    const assertion = expect(loadExistingPages('fixture-token', 'fixture-db')).resolves.toEqual(new Map());
    await vi.runAllTimersAsync();
    await assertion;
    expect(read).toHaveBeenCalledTimes(2);
    const write = vi.fn().mockRejectedValue(new DOMException('fixture', 'TimeoutError'));
    vi.stubGlobal('fetch', write);
    const pending = pushToNotion([offer('x', 'jobs.cz')], 'fixture-token', 'fixture-db');
    await vi.runAllTimersAsync();
    expect((await pending).failed).toBe(1);
    expect(write).toHaveBeenCalledTimes(1);
});

test('preflight recognizes the current Notion Source select property', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => json({ properties: { ...schema, Source: { type: 'select' } } })),
    );
    const assertion = expect(preflightNotionDatabase('fixture-token', 'fixture-db')).resolves.toBe('select');
    await vi.runAllTimersAsync();
    await assertion;
});
test('preflight rejects unexpected Source types with actionable mismatch information', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => json({ properties: { ...schema, Source: { type: 'number' } } })),
    );
    const assertion = expect(preflightNotionDatabase('fixture-token', 'fixture-db')).rejects.toThrow(
        /Source.*rich_text.*select.*number/,
    );
    await vi.runAllTimersAsync();
    await assertion;
});
