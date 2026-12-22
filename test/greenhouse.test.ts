import { expect, test, vi } from 'vitest';
vi.mock('apify', () => ({ log: { warning: vi.fn() } }));
import {
    DEFAULT_GREENHOUSE_BOARDS,
    greenhouseBoardUrl,
    greenhouseDescription,
    parseGreenhousePosting,
    readGreenhouseBoard,
    runGreenhouse,
} from '../src/sources/greenhouse.js';
import { matchesCity, matchesFilters, KEYWORD_GROUPS } from '../src/filters.js';
import type { GreenhouseBoard } from '../src/types.js';
const board: GreenhouseBoard = { token: 'fixture', company: 'Fixture Co' };
const other: GreenhouseBoard = { token: 'fixtureeu', company: 'Euro Fixture' };
const url = (n: number, b = board, eu = false) =>
    'https://job-boards.' + (eu ? 'eu.' : '') + 'greenhouse.io/' + b.token + '/jobs/' + n;
const row = (n: number, loc = 'Praha', title = 'Data Engineer', b = board, eu = false) => ({
    id: n,
    internal_job_id: 100 + n,
    title,
    location: { name: loc },
    offices: [],
    content:
        '&lt;p&gt;Complete introduction.&lt;/p&gt;&lt;h2&gt;Requirements&lt;/h2&gt;&lt;ul&gt;&lt;li&gt;SQL &amp;amp; Python&lt;/li&gt;&lt;li&gt;Data models&lt;/li&gt;&lt;/ul&gt;&lt;p&gt;Closing.&lt;/p&gt;',
    absolute_url: url(n, b, eu),
    company_name: b.company,
});
test('official API host fixed, public token validated, no internal or invalid endpoint', () => {
    expect(greenhouseBoardUrl(board)).toBe(
        'https://boards-api.greenhouse.io/v1/boards/fixture/jobs?content=true',
    );
    expect(() => greenhouseBoardUrl({ ...board, token: '../secret' })).toThrow('Invalid');
    expect(() => greenhouseBoardUrl({ ...board, token: 'internal' })).toThrow('Invalid');
    expect(DEFAULT_GREENHOUSE_BOARDS.map((x) => x.token)).toEqual([
        'similarweb',
        'purestorage',
        'secondfoundation',
        'bloomreach',
        'capco',
    ]);
});
test('encoded full HTML decodes once; requirements, bullets and closing retained', () => {
    expect(greenhouseDescription(row(1).content)).toBe(
        'Complete introduction.\nRequirements\n• SQL & Python\n• Data models\n\nClosing.',
    );
    expect(greenhouseDescription('<p>Literal &lt; 5 and &amp; text.</p>')).toBe('Literal < 5 and & text.');
    expect(greenhouseDescription('<form><p>Application</p></form>')).toBeNull();
    expect(greenhouseDescription('<p>Preview...</p>')).toBeNull();
    expect(parseGreenhousePosting({ ...row(1), truncated: true }, board)).toMatchObject({
        descriptionState: 'partial',
        descriptionText: expect.stringContaining('Complete introduction'),
    });
});
test('global and EU native links, matching posting ID required; prospect posts excluded', () => {
    expect(parseGreenhousePosting(row(1), board)?.url).toBe(url(1));
    expect(parseGreenhousePosting(row(2, 'Brno', 'Data Engineer', other, true), other)?.url).toBe(
        url(2, other, true),
    );
    expect(
        parseGreenhousePosting({ ...row(1), absolute_url: 'https://evil.invalid/fixture/jobs/1' }, board),
    ).toBeNull();
    expect(parseGreenhousePosting({ ...row(1), absolute_url: url(2) }, board)).toBeNull();
    expect(parseGreenhousePosting({ ...row(1), internal_job_id: null }, board)).toBeNull();
});
test('associated job office expands legitimate multi-location options without a Prague hardcode', () => {
    const multi = parseGreenhousePosting(
        { ...row(1, 'Bratislava'), offices: [{ name: 'Brno', location: 'Brno, Czechia' }] },
        board,
    )!;
    expect(multi.location).toBe('Bratislava / Brno, Czechia');
    expect(matchesCity(multi, ['Brno'])).toBe(true);
    expect(matchesCity(multi, ['Praha'])).toBe(false);
    const foreign = parseGreenhousePosting(row(2, 'Bratislava'), board)!;
    expect(matchesCity(foreign, ['Brno'])).toBe(false);
    expect(matchesCity(foreign, [])).toBe(true);
    const restricted = parseGreenhousePosting(
        { ...row(3, 'Slovakia only'), offices: [{ location: 'Brno, Czechia' }] },
        board,
    )!;
    expect(matchesCity(restricted, ['Brno'])).toBe(false);
    const prague = parseGreenhousePosting({ ...row(4, 'Remote'), offices: [{ location: 'Praha' }] }, board)!;
    expect(matchesCity(prague, ['Praha'])).toBe(true);
});
test('one cap across all boards after common filters, dedup and source normalization', async () => {
    const reader = vi.fn(async (b: GreenhouseBoard) =>
        b.token === board.token
            ? [row(1, 'Praha'), row(2, 'Brno'), row(2, 'Brno'), row(3, 'Brno', 'Sales')]
            : [row(4, 'Brno', 'Data Engineer', other, true), row(5, 'Brno', 'Data Engineer', other, true)],
    );
    const result = await runGreenhouse(
        2,
        (o) => matchesCity(o, ['Brno']) && matchesFilters(o, KEYWORD_GROUPS.groupDataBi, []),
        [board, other],
        reader,
    );
    expect(result.map((x) => x.url)).toEqual([url(2), url(4, other, true)]);
    expect(reader).toHaveBeenCalledTimes(2);
});
test('complete array metadata required; access denied is a failure, never switch endpoints', async () => {
    const f = vi.fn(
        async () =>
            new Response(JSON.stringify({ jobs: [row(1)], meta: { total: 2 } }), {
                headers: { 'content-type': 'application/json' },
            }),
    );
    vi.stubGlobal('fetch', f);
    try {
        await expect(readGreenhouseBoard(board)).rejects.toThrow('incomplete');
        expect(f).toHaveBeenCalledTimes(1);
    } finally {
        vi.unstubAllGlobals();
    }
    const denied = vi.fn(async () => new Response('', { status: 403 }));
    vi.stubGlobal('fetch', denied);
    try {
        await expect(runGreenhouse(5, () => true, [board])).rejects.toThrow('All Greenhouse boards failed');
        expect(denied).toHaveBeenCalledTimes(1);
    } finally {
        vi.unstubAllGlobals();
    }
});
test('partial board failure preserves healthy board and logs failure', async () => {
    const r = await runGreenhouse(
        5,
        () => true,
        [board, other],
        async (b) => {
            if (b.token === board.token) throw Error('HTTP 429');
            return [row(3, 'Brno', 'Data Engineer', other, true)];
        },
    );
    expect(r).toHaveLength(1);
});
