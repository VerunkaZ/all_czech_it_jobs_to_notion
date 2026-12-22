import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { matchesCity } from '../src/filters.js';
import type { JobOffer } from '../src/types.js';
const m = vi.hoisted(() => ({
    input: vi.fn(),
    call: vi.fn(),
    list: vi.fn(),
    push: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    read: vi.fn(),
    seen: vi.fn(),
}));
vi.mock('apify', () => ({
    Actor: {
        init: vi.fn(),
        exit: vi.fn(),
        getInput: m.input,
        getValue: m.seen,
        setValue: vi.fn(),
        pushData: m.push,
        call: m.call,
        apifyClient: { dataset: () => ({ listItems: m.list }) },
    },
    log: { info: m.info, warning: m.warn },
}));
vi.mock('../src/sources/fetch.js', () => ({ fetchText: m.read }));
beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.stubEnv('NOTION_TOKEN', undefined);
    vi.stubEnv('notion_database_id', undefined);
    m.call.mockResolvedValue({ defaultDatasetId: 'mock', status: 'SUCCEEDED' });
});
afterEach(() => {
    vi.unstubAllEnvs();
});
const row = (id: string, query = 'data engineer', location = 'Brno', title = 'Data Engineer') => ({
    url: 'https://example.invalid/jobs/' + id,
    query,
    location,
    title,
});
async function run(source: string, limit = 2, queries = ['data engineer', 'python']) {
    m.input.mockReturnValue({
        sources: [source],
        cities: ['Brno'],
        searchQueries: queries,
        maxItemsPerSource: limit,
        customKeywords: ['Python'],
        groupDataBi: true,
        excludeKeywords: ['senior'],
    });
    await import('../src/main.js');
    const prefix = 'SOURCE_QUALITY ' + source + ': ';
    const report = m.info.mock.calls.map(([line]) => line as string).find((line) => line.startsWith(prefix))!;
    const data: JobOffer[] = m.push.mock.calls[0]?.[0] ?? [];
    return { ids: data.map((o) => o.url.split('/').at(-1)), report: JSON.parse(report.slice(prefix.length)) };
}
test.each([
    ['Berlin / remote', false],
    ['Brno-sever (hybrid)', true],
    ['Remote (CZ)', true],
    ['Remote - US', false],
    ['Brnohrad', false],
    ['London / Praha (hybrid)', false],
    ['Berlin / Brno (hybrid)', true],
    ['Remote / Berlin', false],
    ['Ostrava, home office', false],
    ['Remote', true],
    ['', true],
] as const)('city eligibility %s', (location, expected) =>
    expect(matchesCity({ location } as JobOffer, ['Brno'])).toBe(expected),
);
test('StartupJobs retains exact IDs from distinct queries after validation, city, title, seen and duplicate checks', async () => {
    m.seen.mockReturnValue([row('old').url]);
    m.list.mockResolvedValue({
        items: [
            { ...row('bad'), url: 'javascript:void(0)' },
            row('wrong', 'a', 'Berlin / Remote'),
            row('sen', 'b', 'Brno', 'Senior Data Engineer'),
            row('old'),
            row('a'),
            row('a?utm_source=x'),
            row('b'),
            row('c', 'python'),
        ],
    });
    const result = await run('startupjobs.cz', 2, ['data engineer', 'python', 'a', 'b']);
    expect(result.ids).toEqual(['a', 'c']);
    expect(m.call).toHaveBeenCalledTimes(1);
    expect(result.report).toMatchObject({
        returned: 8,
        valid: 7,
        kept: 2,
        matched: 2,
        outsideCity: 1,
        filteredOut: 1,
        duplicates: 2,
    });
});
test('StartupJobs reads bounded dataset pages and reports remaining rows', async () => {
    m.list
        .mockResolvedValueOnce({ items: [row('bad', 'python', 'London')], total: 3 })
        .mockResolvedValueOnce({ items: [row('ok')], total: 3 });
    const r = await run('startupjobs.cz', 1);
    expect(r.ids).toEqual(['ok']);
    expect(m.list.mock.calls.map(([p]) => [p.offset, p.limit])).toEqual([
        [0, 2],
        [1, 1],
    ]);
    expect(r.report).toMatchObject({ discovery: 'budget_exhausted', requests: 1, datasetReads: 2 });
});
test('an empty dataset and failed child are distinct', async () => {
    m.list.mockResolvedValue({ items: [], total: 0 });
    expect((await run('startupjobs.cz')).report.discovery).toBe('empty');
});
test('failed child never reads a dataset or logs its payload', async () => {
    m.call.mockResolvedValue({
        status: 'FAILED',
        defaultDatasetId: 'ignored',
        statusMessage: 'private-marker',
    });
    m.list.mockResolvedValue({ items: [] });
    expect((await run('startupjobs.cz')).report.status).toBe('failed');
    expect(m.list).not.toHaveBeenCalled();
    expect(JSON.stringify(m.warn.mock.calls)).not.toContain('private-marker');
});
test.each(['jobs.cz', 'profesia.cz'])(
    'shares the original two-row budget across both queries on %s',
    async (source) => {
        m.list
            .mockResolvedValueOnce({ items: [row('first'), row('second')] })
            .mockResolvedValueOnce({ items: [row('third', 'python')] });
        const r = await run(source);
        expect(r.ids).toEqual(['first', 'third']);
        expect(m.call.mock.calls.map(([, p]) => p.results_wanted ?? p.maxItems)).toEqual([1, 1]);
        expect(r.report).toMatchObject({ requests: 2, discovery: 'budget_exhausted' });
    },
);
const card = (id: string, title = 'Data Engineer') =>
    '<a class="job-thumbnail" href="/job/' + id + '"><p class="job-thumbnail-title">' + title + '</p></a>';
test('Cocuma uses whole fetched pages, one per distinct query, then interleaves relevant identities', async () => {
    m.read
        .mockResolvedValueOnce(card('x', 'Designer') + card('a') + card('b'))
        .mockResolvedValueOnce(card('a') + card('c', 'Python'));
    const r = await run('cocuma.cz', 2, ['data engineer', 'python', 'python']);
    expect(r.ids).toEqual(['a', 'c']);
    expect(m.read).toHaveBeenCalledTimes(2);
    expect(r.report).toMatchObject({ requests: 2, discovery: 'budget_exhausted' });
});
test('unrecognized listing is not a confirmed empty source', async () => {
    m.read.mockResolvedValue('<html>unexpected page</html>');
    expect((await run('cocuma.cz', 1, ['python'])).report.discovery).toBe('unrecognized');
});
test('partial query failure retains valid matches', async () => {
    m.read.mockResolvedValueOnce(card('ok')).mockRejectedValueOnce(Error('private-marker'));
    const r = await run('cocuma.cz');
    expect(r.ids).toEqual(['ok']);
    expect(r.report).toMatchObject({ discovery: 'partial_error', requests: 2 });
});
test('Jobsik follows only exact next page numbers until a qualifying row', async () => {
    const job = (id: string, title: string) =>
        '<div class="job-item"><h2 class="job-item__title"><a href="/nabidka-' +
        id +
        '/">' +
        title +
        '</a></h2></div>';
    m.read
        .mockResolvedValueOnce(
            job('1', 'Designer') + '<a href="?paginator-page=20"></a><a href="?paginator-page=2"></a>',
        )
        .mockResolvedValueOnce(job('2', 'Data Engineer'));
    const r = await run('jobsik.cz', 1);
    expect(m.read.mock.calls[1]?.[0]).toMatch(/page=2$/);
    expect(m.push.mock.calls[0][0][0].url).toBe('https://www.jobsik.cz/nabidka-2/');
    expect(r.report.requests).toBe(2);
});
test.each([
    [
        'datatalk.cz',
        '<article class="h-feed"><li class="h-entry"><a class="p-name u-url" href="https://example.invalid/1">TITLE</a></li></article>',
    ],
    ['junior.guru', '<li class="jobs-item"><a class="jobs-title-link" href="/job/1">TITLE</a></li>'],
    [
        'prace-brigady.cz',
        '<div class="jobOffer"><a class="jobOffer__title" href="/inzerat.php?id=1">TITLE</a></div>',
    ],
    [
        'jenfirmy.cz',
        '<div class="offer-cont"><a data-cy="offer-card-link" href="/nabidka/aaaaa1">TITLE</a></div>',
    ],
    ['prace.katalog.cz', '<div class="job"><h3><a href="/nabidka-prace/1">TITLE</a></h3></div>'],
    ['jobstack.it', '<a href="/it-job/python-developer/1">TITLE</a>'],
])('rejects excluded first listing before cap on %s', async (source, template) => {
    m.read
        .mockResolvedValueOnce(
            template.replace('TITLE', 'Senior Python') +
                template.replace('1', '2').replace('TITLE', 'Python'),
        )
        .mockResolvedValue('');
    const r = await run(source, 1, ['python']);
    expect(r.ids).toHaveLength(1);
    expect(m.push.mock.calls[0][0][0].url).toMatch(/2$/);
});
test('Jobstack reader failure does not report a successful empty listing', async () => {
    m.read.mockRejectedValue(Error('offline'));
    expect((await run('jobstack.it', 1, ['python'])).report.status).toBe('failed');
});
test('Jooble evaluates the complete authorized mock page without a second request', async () => {
    vi.stubEnv('JOOBLE_API_KEY', 'synthetic');
    const request = vi.fn(async () =>
        Response.json({
            totalCount: 3,
            jobs: ['Senior Python', 'Python'].map((title, i) => ({
                title,
                id: i + 1,
                link: 'https://cz.jooble.org/jobs/' + (i + 1),
            })),
        }),
    );
    vi.stubGlobal('fetch', request);
    try {
        const r = await run('cz.jooble.org', 1);
        expect(r.ids).toEqual(['2']);
        expect(request).toHaveBeenCalledTimes(1);
        expect(r.report.discovery).toBe('budget_exhausted');
    } finally {
        vi.unstubAllGlobals();
    }
});
test('Jobsik rejects off-origin pagination even when the page number matches', async () => {
    m.read
        .mockResolvedValueOnce(
            '<div class="job-item"><h2 class="job-item__title"><a href="/nabidka-1/">Other</a></h2></div><a href="https://example.invalid/?paginator-page=2"></a>',
        )
        .mockResolvedValue('');
    await run('jobsik.cz', 2);
    expect(m.read).toHaveBeenCalledTimes(1);
});
test('a malformed Cocuma card does not discard a later valid posting', async () => {
    m.read.mockResolvedValue(card('bad').replace('/job/bad', 'http://[') + card('ok'));
    expect((await run('cocuma.cz', 1, ['python'])).ids).toEqual(['ok']);
});
test('an incomplete empty dataset page cannot spin or claim exhaustion of the dataset', async () => {
    m.list.mockResolvedValue({ items: [], total: 2 });
    const r = await run('startupjobs.cz');
    expect(m.list).toHaveBeenCalledTimes(1);
    expect(r.report.status).toBe('failed');
});
test('a source with no requested queries starts no child', async () => {
    m.list.mockResolvedValue({ items: [] });
    const r = await run('startupjobs.cz', 1, []);
    expect(m.call).not.toHaveBeenCalled();
    expect(r.report.discovery).toBe('no_queries');
});

test('invalid source never opens persisted storage', async () => {
    await expect(run('not-a-source')).rejects.toThrow('Invalid input: sources');
    expect(m.seen).not.toHaveBeenCalled();
});
test('malformed rows cannot become a confirmed empty dataset', async () => {
    m.list.mockResolvedValue({ items: [null], total: 1 });
    expect((await run('startupjobs.cz')).report.discovery).toBe('unrecognized');
});
test('bad company metadata cannot lose the rest of a child dataset', async () => {
    m.list.mockResolvedValue({ items: [{ ...row('a'), company: {} }, row('b')], total: 2 });
    const r = await run('jobs.cz', 2, ['python']);
    expect(r.ids).toContain('b');
});
test('an empty first query leaves its unused row available to later queries', async () => {
    m.list
        .mockResolvedValueOnce({ items: [], total: 0 })
        .mockResolvedValueOnce({ items: [row('p', 'python'), row('q', 'python')], total: 2 });
    const r = await run('profesia.cz');
    expect(r.ids).toEqual(['p', 'q']);
    expect(m.call.mock.calls.map(([, p]) => p.maxItems)).toEqual([1, 2]);
});
test('query identity keeps meaningful URL parameters and collapses tracking variants', async () => {
    m.list.mockResolvedValue({ items: [row('job?id=1'), row('job?id=1&utm_source=x'), row('job?id=2')] });
    expect((await run('startupjobs.cz')).ids).toEqual(['job?id=1', 'job?id=2']);
});
test('Jobsik stops at the terminal page with no relevant jobs', async () => {
    m.read.mockResolvedValue(
        '<div class="job-item"><h2 class="job-item__title"><a href="/nabidka-1/">Other</a></h2></div>',
    );
    const r = await run('jobsik.cz');
    expect(r.report).toMatchObject({ discovery: 'complete', requests: 1, filteredOut: 1, matched: 0 });
});

test('unknown StartupJobs JSON is not a successful zero-match run', async () => {
    m.list.mockResolvedValue({ items: [{ unknown: true }], total: 1 });
    const r = await run('startupjobs.cz');
    expect(r.report.discovery).toBe('unrecognized');
    expect(r.report.status).toBe('partial');
});
test('per-search caps cannot be attributed to individual terms without query labels', async () => {
    m.list.mockResolvedValue({ items: [{ ...row('a'), query: undefined }], total: 1 });
    const r = await run('startupjobs.cz');
    expect(r.ids).toEqual(['a']);
    expect(r.report.discovery).not.toBe('complete');
});
test('Cocuma mixed success never reports a skipped query as fully covered', async () => {
    m.read.mockResolvedValueOnce(card('a')).mockResolvedValueOnce('changed markup');
    const r = await run('cocuma.cz');
    expect(r.report).toMatchObject({ status: 'partial', discovery: 'unrecognized', requests: 2 });
    expect(r.ids).toEqual(['a']);
});

test('global run limit applies to deduplicated and relevant candidates from all selected sources', async () => {
    m.input.mockReturnValue({
        sources: ['jobs.cz', 'profesia.cz'],
        cities: ['Brno'],
        searchQueries: ['python'],
        maxItemsPerSource: 5,
        maxItemsPerRun: 2,
        groupDataBi: true,
    });
    m.list
        .mockResolvedValueOnce({ items: [row('a'), row('b'), row('foreign', 'python', 'Berlin')], total: 3 })
        .mockResolvedValueOnce({ items: [row('c'), row('d')], total: 2 });
    await import('../src/main.js');
    expect((m.push.mock.calls[0][0] as JobOffer[]).map((o) => o.url.split('/').at(-1))).toEqual(['a', 'c']);
    expect(m.call).toHaveBeenCalledTimes(2);
});
test('shared child failure reports the actual sanitized HTTP status', async () => {
    m.call.mockRejectedValue(new Error('HTTP 503 for https://example.invalid/?token=fixture-secret'));
    const r = await run('jobs.cz');
    expect(r.report).toMatchObject({ status: 'failed', diagnostic: 'HTTP 503' });
    expect(JSON.stringify(m.warn.mock.calls)).not.toContain('fixture-secret');
});
