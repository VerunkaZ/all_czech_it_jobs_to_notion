import { test, expect, vi, afterEach } from 'vitest';
import {
    parseAtmoskopLinks,
    parseAtmoskopDetail,
    runAtmoskop,
    readAtmoskopHtml,
} from '../src/sources/atmoskop.js';
import { matchesCity, matchesFilters } from '../src/filters.js';
import { pushToNotion } from '../src/notion.js';
const BASE = 'https://www.atmoskop.cz';
const url = (suffix: string) => BASE + '/nabidka-prace/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa' + suffix;
const listing = (...urls: string[]) => urls.map((x) => '<a href="' + x + '">Job</a>').join('');
const FULL = 'Build data pipelines.\n\nRequirements: SQL and Python.\n\nBenefits: flexible work.';
function detail(title = 'Data Engineer', city = 'Praha', description = FULL, validThrough = '2099-12-30') {
    return (
        '<h1>' +
        title +
        '</h1><script type="application/ld+json">' +
        JSON.stringify({
            '@type': 'JobPosting',
            title,
            description,
            validThrough,
            hiringOrganization: { name: 'Synthetic employer' },
            jobLocation: { address: { addressLocality: city } },
        }) +
        '</script>'
    );
}
afterEach(() => vi.unstubAllGlobals());

test('only observed native UUID route, de-duped tracking URLs; no generic or foreign links', () => {
    expect(
        parseAtmoskopLinks(
            listing(
                url('1') + '?rps=474',
                url('1'),
                'https://jobs.cz/rpd/1/',
                '/firma',
                'https://evil.example/nabidka-prace/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1',
            ),
        ),
    ).toEqual([url('1')]);
});
test('strict complete structured detail, rejects missing metadata, expired and wrong title', () => {
    expect(parseAtmoskopDetail(detail(), url('1'))?.descriptionText).toBe(FULL);
    expect(parseAtmoskopDetail(detail('Data Engineer', 'Praha', 'Preview ...'), url('1'))).toMatchObject({
        descriptionText: 'Preview ...',
        descriptionState: 'partial',
    });
    expect(parseAtmoskopDetail(detail('Data Engineer', 'Praha', FULL, '2020-01-01'), url('1'))).toBeNull();
    expect(
        parseAtmoskopDetail(detail().replace('<h1>Data Engineer</h1>', '<h1>Different role</h1>'), url('1')),
    ).toBeNull();
    expect(parseAtmoskopDetail('<h1>Career site</h1>', url('1'))).toBeNull();
});
test('uses actual shared filter and Notion writer, source capped, body preserves full text, no duplicate page', async () => {
    const pages = new Map([
        [BASE + '/prehled-pracovnich-pozic', listing(url('1'), url('2'), url('1'), url('3'), url('4'))],
        [url('1'), detail()],
        [url('2'), detail('Data Engineer', 'Brno')],
        [url('3'), detail('Sales Assistant')],
        [url('4'), detail()],
    ]);
    const read = vi.fn(async (u: string) => {
        if (!pages.has(u)) throw Error('unexpected fetch');
        return pages.get(u)!;
    });
    const offers = await runAtmoskop(
        1,
        (o) => matchesCity(o, ['Praha']) && matchesFilters(o, ['Data Engineer'], []),
        read,
    );
    expect(offers.map((o) => o.url)).toEqual([url('1')]);
    const requests: any[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: any) => {
        requests.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ id: 'synthetic-page' }), { status: 200 });
    });
    const result = await pushToNotion(offers, 'fixture-token', 'fixture-db');
    expect(result.created).toBe(1);
    expect(requests[0].properties.Source.rich_text[0].text.content).toBe('atmoskop.cz');
    expect(requests[0].children[0].toggle.children[0].paragraph.rich_text[0].text.content).toBe(FULL);
    expect(requests).toHaveLength(1);
});
test('source rejects unrecognized listing and stops on denial', async () => {
    await expect(
        runAtmoskop(
            5,
            () => true,
            async () => '<h1>Unexpected</h1>',
        ),
    ).rejects.toThrow('contract');
    const fetch = vi.fn(async () => new Response('Denied', { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    await expect(readAtmoskopHtml(BASE + '/prehled-pracovnich-pozic')).rejects.toThrow('403');
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(readAtmoskopHtml('https://evil.example/')).rejects.toThrow('Unexpected');
    expect(fetch).toHaveBeenCalledTimes(1);
});

test('native rendered HTML contract without JSON-LD, structurally faithful sanitized excerpt', () => {
    const id = url('1').split('/').at(-1);
    const html = `<div class="jobDescriptionDetail_JobDescriptionDetail__SJpTn">
      <div><h1>Data Engineer</h1><div class="jobDescriptionDetail_JobDescriptionDetail__aboutCompany__bSVbb">
        <div class="jobDescriptionDetail_JobDescriptionDetail__aboutCompanyInfo__ciCGp"><span>Fixture Co</span></div>
        <div class="jobDescriptionDetail_JobDescriptionDetail__aboutCompanyInfo__ciCGp"><span>Praha-Karlín</span></div></div></div>
      <div data-cy="job-application-link"><a href="/odpovedet-na-nabidku/${id}?rps=474"><button>Jdu odpovědět</button></a></div>
      <div class="mb-800"><div class="mb-800">Intro sentence.</div><div><h2>Tasks</h2><ul><li>Build pipelines.</li><li>Use SQL.</li></ul><p>Final sentence.</p></div></div>
      <div><h2>Benefity</h2><p>Training and leave.</p></div>
      <div><h2>O pozici</h2><dl><div><dt>Kdo hledá:</dt><dd>Fixture Co (Zaměstnavatel)</dd></div><div><dt>Místo pracoviště:</dt><dd>Praha-Karlín</dd></div></dl></div>
      <div data-cy="job-application-link"><a href="/odpovedet-na-nabidku/${id}"><button>Jdu odpovědět</button></a></div>
      </div><footer>Unrelated footer.</footer>`;
    const parsed = parseAtmoskopDetail(html, url('1'));
    expect(parsed).toMatchObject({ title: 'Data Engineer', company: 'Fixture Co', location: 'Praha-Karlín' });
    expect(parsed!.descriptionText).toContain('Intro sentence.');
    expect(parsed!.descriptionText).toContain('• Build pipelines.');
    expect(parsed!.descriptionText).toContain('Training and leave.');
    expect(parsed!.descriptionText).not.toContain('Unrelated footer.');
    expect(parsed!.descriptionText).not.toContain('Jdu odpovědět');
    expect(
        parseAtmoskopDetail(html.replaceAll(id, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), url('1')),
    ).toBeNull();
    expect(
        parseAtmoskopDetail(html.replace('class="mb-800"><div', 'class="unexpected"><div'), url('1')),
    ).toBeNull();
});
