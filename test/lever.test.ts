import { expect, test, vi } from 'vitest';
vi.mock('apify', () => ({ log: { warning: vi.fn() } }));
import {
    DEFAULT_LEVER_BOARDS,
    fullLeverDescription,
    leverPageUrl,
    parseLeverPosting,
    readLeverPage,
    runLever,
} from '../src/sources/lever.js';
import { matchesCity, matchesFilters, KEYWORD_GROUPS } from '../src/filters.js';
import type { LeverBoard } from '../src/types.js';

const board: LeverBoard = { site: 'fixture', company: 'Fixture Co', region: 'global' };
const eu: LeverBoard = { site: 'fixture-eu', company: 'Euro Fixture', region: 'eu' };
const id = (n: number) => 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa' + n;
const row = (n: number, location = 'Praha', title = 'Data Engineer', b = board) => ({
    id: id(n),
    text: title,
    categories: { location, allLocations: [location] },
    country: 'CZ',
    description: '<p>Intro paragraph.</p><p>Role duties.</p>',
    descriptionPlain: 'Intro paragraph.\nRole duties.',
    openingPlain: 'Do not duplicate opening',
    descriptionBodyPlain: 'Do not duplicate body',
    lists: [
        { text: 'Requirements', content: '<li>Python</li><li>SQL</li>' },
        { text: 'Benefits', content: '<li>Training</li>' },
    ],
    additional: '<p>Closing paragraph.</p>',
    additionalPlain: 'Closing paragraph.',
    hostedUrl:
        'https://' + (b.region === 'eu' ? 'jobs.eu.lever.co' : 'jobs.lever.co') + '/' + b.site + '/' + id(n),
    workplaceType: 'hybrid',
});
test('official API hosts are pinned and board paths/offsets validated', () => {
    expect(leverPageUrl(board, 0)).toBe('https://api.lever.co/v0/postings/fixture?mode=json&limit=50&skip=0');
    expect(leverPageUrl(eu, 50)).toBe(
        'https://api.eu.lever.co/v0/postings/fixture-eu?mode=json&limit=50&skip=50',
    );
    expect(() => leverPageUrl({ ...board, site: '../../evil' }, 0)).toThrow('Invalid');
    expect(() => leverPageUrl(board, 1)).toThrow('Invalid');
    expect(DEFAULT_LEVER_BOARDS).toHaveLength(5);
});
test('combined body, requirements, benefits and closing appear once and preserve list structure', () => {
    const r = parseLeverPosting(row(1), board);
    expect(r?.descriptionText).toBe(
        'Intro paragraph.\nRole duties.\n\nRequirements\n• Python\n• SQL\n\nBenefits\n• Training\n\nClosing paragraph.',
    );
    expect(r?.descriptionText).not.toContain('Do not duplicate');
    expect(r?.company).toBe('Fixture Co');
});
test('list-only full posting succeeds; empty or partial data fails closed', () => {
    const only = {
        ...row(1),
        description: '',
        descriptionPlain: '',
        openingPlain: '',
        descriptionBodyPlain: '',
    };
    expect(fullLeverDescription(only)).toContain('Requirements\n• Python');
    expect(fullLeverDescription({ ...only, lists: [] })).toBeNull();
    expect(fullLeverDescription({ ...only, lists: [{ text: 'Requirements' }] })).toBeNull();
    expect(fullLeverDescription({ ...row(1), descriptionTruncated: true })).toBeNull();
    expect(parseLeverPosting({ ...row(1), descriptionTruncated: true }, board)).toMatchObject({
        descriptionState: 'partial',
        descriptionText: expect.stringContaining('Role duties'),
    });
    expect(fullLeverDescription({ ...row(1), additional: '<p>Preview...</p>' })).toBeNull();
});
test('URL and location fields are constrained; multi-location accepted by existing city filters', () => {
    expect(
        parseLeverPosting({ ...row(1), hostedUrl: 'https://evil.invalid/fixture/' + id(1) }, board),
    ).toBeNull();
    expect(
        parseLeverPosting({ ...row(1), hostedUrl: 'https://jobs.lever.co/fixture/' + id(2) }, board),
    ).toBeNull();
    const regional = parseLeverPosting(row(1, 'Brno'), board)!;
    expect(matchesCity(regional, ['Brno'])).toBe(true);
    expect(matchesCity(regional, ['Praha'])).toBe(false);
    expect(matchesCity(regional, [])).toBe(true);
    expect(
        matchesCity(
            parseLeverPosting(
                {
                    ...row(2, 'Ostrava'),
                    categories: { location: 'Ostrava', allLocations: ['Ostrava', 'Praha'] },
                },
                board,
            )!,
            ['Praha'],
        ),
    ).toBe(true);
    expect(
        matchesCity(parseLeverPosting({ ...row(3), categories: {}, workplaceType: 'remote' }, board)!, [
            'Praha',
        ]),
    ).toBe(true);
});
test('one cap across all boards, dedup and shared city/title filters; no Prague hardcode', async () => {
    const get = vi.fn(async (b: LeverBoard) =>
        b.site === board.site
            ? [row(1, 'Praha'), row(2, 'Brno'), row(2, 'Brno'), row(3, 'Brno', 'Sales')]
            : [row(4, 'Brno', 'Data Engineer', eu), row(5, 'Brno', 'Data Engineer', eu)],
    );
    const result = await runLever(
        2,
        (o) => matchesCity(o, ['Brno']) && matchesFilters(o, KEYWORD_GROUPS.groupDataBi, []),
        [board, eu],
        get,
    );
    expect(result.map((x) => x.url)).toEqual([
        row(2).hostedUrl,
        row(4, 'Brno', 'Data Engineer', eu).hostedUrl,
    ]);
    expect(get).toHaveBeenCalledTimes(2);
});
test('public API success shape, refusal and no second endpoint or fallback on failure', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    try {
        await expect(readLeverPage(board, 0)).rejects.toThrow('HTTP 403');
        expect(fetch).toHaveBeenCalledTimes(1);
        await expect(runLever(5, () => true, [board])).rejects.toThrow('All Lever boards failed');
        expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
        vi.unstubAllGlobals();
    }
});
test('a single failed employer does not prevent other official boards', async () => {
    const res = await runLever(
        5,
        () => true,
        [board, eu],
        async (b) => {
            if (b.site === board.site) throw Error('HTTP 403');
            return [row(3, 'Brno', 'Data Engineer', eu)];
        },
    );
    expect(res).toHaveLength(1);
});

test('pagination continues after fifty nonmatches and stops when source cap is satisfied', async () => {
    const read = vi.fn(async (_b: LeverBoard, skip: number) =>
        skip === 0 ? Array.from({ length: 50 }, () => row(1, 'Praha', 'Sales Assistant')) : [row(2, 'Brno')],
    );
    const accepted = await runLever(
        1,
        (o) => matchesCity(o, ['Brno']) && matchesFilters(o, KEYWORD_GROUPS.groupDataBi, []),
        [board],
        read,
    );
    expect(accepted.map((x) => x.title)).toEqual(['Data Engineer']);
    expect(read.mock.calls.map((x) => x[1])).toEqual([0, 50]);
});
