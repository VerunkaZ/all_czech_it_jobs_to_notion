import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { JobOffer } from '../src/types.js';

const p = JSON.parse(readFileSync('.actor/input_schema.json', 'utf8')).properties;
const mocks = vi.hoisted(() => ({
    input: vi.fn(),
    notion: vi.fn(async () => new Map()),
    preflight: vi.fn(async () => undefined),
    jobs: vi.fn(async () => []),
    titans: vi.fn(async () => []),
    lever: vi.fn<typeof import('../src/sources/lever.js').runLever>(async () => []),
    greenhouse: vi.fn<typeof import('../src/sources/greenhouse.js').runGreenhouse>(async () => []),
    info: vi.fn(),
}));
vi.mock('apify', () => ({
    Actor: {
        openKeyValueStore: vi.fn(async () => ({ getValue: async () => [], setValue: async () => undefined })),
        init: vi.fn(),
        getInput: mocks.input,
        getValue: vi.fn(),
        setValue: vi.fn(),
        exit: vi.fn(),
    },
    log: { info: mocks.info, warning: vi.fn() },
}));
vi.mock('../src/notion.js', () => ({
    loadExistingPages: mocks.notion,
    preflightNotionDatabase: mocks.preflight,
}));
vi.mock('../src/sources.js', () => ({ runJobsCz: mocks.jobs }));
vi.mock('../src/sources/titans.js', () => ({ runTitans: mocks.titans }));
vi.mock('../src/sources/lever.js', { spy: true });
vi.mock('../src/sources/greenhouse.js', { spy: true });
afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv('NOTION_TOKEN', 'synthetic');
    vi.stubEnv('notion_database_id', 'example');
});
async function run(input: unknown) {
    mocks.input.mockReturnValue(input);
    const lever = await import('../src/sources/lever.js');
    const greenhouse = await import('../src/sources/greenhouse.js');
    vi.mocked(lever.runLever).mockImplementation(mocks.lever);
    vi.mocked(greenhouse.runGreenhouse).mockImplementation(mocks.greenhouse);
    await import('../src/main.js');
}
test('one default ID per runner and no new candidates', () => {
    const ids = p.sources.default;
    expect(ids).toHaveLength(26);
    expect(new Set(ids).size).toBe(26);
    expect(ids).toEqual(expect.arrayContaining(['titans.cz', 'lever.co', 'greenhouse.io']));
    for (const id of [
        'join.titans.eu',
        'indeed.com',
        'inwork.cz',
        'tip-prace.cz',
        'contractors.cz',
        'atmoskop.cz',
    ])
        expect(ids).not.toContain(id);
});
test('Console prefills match defaults including queries', () => {
    expect(p.searchQueries?.editor).toBe('stringList');
    for (const field of Object.values(p) as { default?: unknown; prefill?: unknown }[])
        if (field.default !== undefined) expect(field.prefill).toEqual(field.default);
});
test('omitted query and limit use Console values', async () => {
    await run({ sources: ['jobs.cz'] });
    expect(mocks.jobs).toHaveBeenCalledWith(
        ['data engineer', 'data analyst', 'python', 'machine learning', 'bi developer'],
        5,
    );
});
test('saved choices override defaults, even empty lists and false', async () => {
    await run({
        sources: ['jobs.cz', 'jobs.cz'],
        searchQueries: ['QA'],
        maxItemsPerSource: 500,
        cities: [],
        groupDataBi: false,
        customKeywords: [],
        excludeKeywords: [],
    });
    expect(mocks.jobs).toHaveBeenCalledExactlyOnceWith(['QA'], 500);
    expect(mocks.titans).not.toHaveBeenCalled();
});
test('legacy alias reports under the canonical ID', async () => {
    await run({ sources: ['join.titans.eu'] });
    expect(mocks.titans).toHaveBeenCalledTimes(1);
    expect(mocks.info).toHaveBeenCalledWith(expect.stringContaining('SOURCE_RESULT titans.cz:'));
});
test('legacy pair shares a single budget', async () => {
    await run({ sources: ['titans.cz', 'join.titans.eu'], maxItemsPerSource: 1 });
    expect(mocks.titans).toHaveBeenCalledExactlyOnceWith(1, expect.any(Set), expect.any(Function));
});
test('employer sources need only their ID and inherit city and title defaults', async () => {
    await run({ sources: ['lever.co', 'greenhouse.io'] });
    for (const mock of [mocks.lever, mocks.greenhouse]) {
        expect(mock).toHaveBeenCalledTimes(1);
        const [, accept, boards] = mock.mock.calls[0];
        expect(boards).toHaveLength(5);
        const offer = {
            title: 'Data engineer',
            location: 'Praha',
            url: 'https://example.invalid/job',
        } as JobOffer;
        expect(accept(offer)).toBe(true);
        expect(accept({ ...offer, location: 'Brno' })).toBe(false);
        expect(accept({ ...offer, title: 'Senior Data Engineer' })).toBe(false);
        expect(accept({ ...offer, title: 'Chef' })).toBe(false);
    }
});
test('saved filters remain effective on employer sources', async () => {
    await run({
        sources: ['lever.co'],
        cities: [],
        groupDataBi: false,
        customKeywords: ['Chef'],
        excludeKeywords: [],
    });
    const accept = mocks.lever.mock.calls[0][1];
    const offer = { title: 'Senior Chef', location: 'Brno', url: 'https://example.invalid/job' } as JobOffer;
    expect(accept(offer)).toBe(true);
    expect(accept({ ...offer, title: 'Data Engineer' })).toBe(false);
});
test.each([
    { sources: ['unknown'] },
    { maxItemsPerSource: 0 },
    { maxItemsPerSource: 501 },
    { maxItemsPerSource: 1.2 },
    { cities: 'Praha' },
    { searchQueries: [42] },
    { groupDataBi: 'false' },
    { excludeKeywords: [null] },
    { customKeywords: ['  '] },
    { sources: null },
])('rejects malformed input before external reads %#', async (invalid) => {
    await expect(run({ sources: ['jobs.cz'], ...invalid })).rejects.toThrow(/^Invalid input:/);
    expect(mocks.notion).not.toHaveBeenCalled();
    expect(mocks.jobs).not.toHaveBeenCalled();
});
test.each([
    { sources: ['lever.co'], leverBoards: [{}] },
    { sources: ['greenhouse.io'], greenhouseBoards: [{}] },
    {
        sources: ['lever.co'],
        leverBoards: Array(21).fill({ site: 'fixture', region: 'global', company: 'Example' }),
    },
    { indeedExport: 'bad' },
    { sources: [], descriptionBackfill: 'true' },
])('rejects invalid optional settings before lookup %#', async (invalid) => {
    await expect(run({ sources: ['jobs.cz'], ...invalid })).rejects.toThrow(/^Invalid input:/);
    expect(mocks.notion).not.toHaveBeenCalled();
});
test('empty selection does not enable defaults', async () => {
    await run({ sources: [] });
    for (const mock of [mocks.jobs, mocks.lever, mocks.greenhouse, mocks.titans])
        expect(mock).not.toHaveBeenCalled();
});

test('all omitted source defaults resolve before the first external lookup', async () => {
    const boundary = new Error('Reached mock lookup');
    mocks.notion.mockRejectedValueOnce(boundary);
    await expect(run({})).rejects.toBe(boundary);
    expect(mocks.jobs).not.toHaveBeenCalled();
});

test('invalid Notion schema prevents all source network work', async () => {
    mocks.preflight.mockRejectedValueOnce(new Error('Notion database property mismatch: URL'));
    await expect(run({ sources: ['jobs.cz'] })).rejects.toThrow('property mismatch');
    expect(mocks.jobs).not.toHaveBeenCalled();
    expect(mocks.notion).not.toHaveBeenCalled();
});

test('missing SDK input is equivalent to omitted input, but decoding and transport failures are not swallowed', async () => {
    const { readActorInput } = await import('../src/input.js');
    const missing = Object.assign(new Error('missing'), { name: 'ActorInputError', code: 'NOT_FOUND' });
    const malformed = Object.assign(new Error('invalid'), { name: 'ActorInputError', code: 'PARSE_FAILED' });
    expect(
        await readActorInput(async () => {
            throw missing;
        }),
    ).toEqual({});
    expect(await readActorInput(async () => null)).toEqual({});
    expect(await readActorInput(async () => ({ sources: [] }))).toEqual({ sources: [] });
    await expect(
        readActorInput(async () => {
            throw malformed;
        }),
    ).rejects.toBe(malformed);
    await expect(
        readActorInput(async () => {
            throw Error('transport');
        }),
    ).rejects.toThrow('transport');
});
