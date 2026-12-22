import { expect, test, vi } from 'vitest';
import {
    parseContractorsListing,
    parseContractorsDetail,
    runContractors,
    readContractorsHtml,
} from '../src/sources/contractors.js';

const base = 'https://www.contractors.cz';
const list = base + '/cz/nabizene-pozice';
const url = (n: number) => list + '/analyza-a-architektura/' + n + '-data-engineer';
const card = (n: number, title = 'Data Engineer', status = 'Aktuální') =>
    '<div class="project-intro"><div class="heading-box"><h2><a href="' +
    url(n) +
    '">' +
    title +
    '</a></h2><span class="label-status">' +
    status +
    '</span></div></div>';
const page = (content: string, next = '') =>
    '<main><h1>Pracovní nabídky</h1>' +
    content +
    (next ? '<nav><a aria-label="Přejít na následující stránku" href="' + next + '">›</a></nav>' : '') +
    '</main>';
const detail = (
    title = 'Data Engineer',
    city = 'Praha',
    status = 'Aktuální',
    body = '<p>Complete posting.</p><h2>Co pozice obnáší</h2><ul><li>Design SQL models</li><li>Maintain data pipelines</li></ul><h2>Co potřebujeme</h2><p>Python &amp; SQL.</p>',
) =>
    '<main><h1 itemprop="headline">' +
    title +
    '</h1><div class="info-stripe"><span class="label-status">' +
    status +
    '</span><div class="info-line"><span class="fa-map-marker-alt">' +
    city +
    '</span><span class="fa-coins">5000 Kč/MD</span></div></div><div class="article"><div class="contract-inner">' +
    body +
    '</div><form><p>Unrelated contact form</p></form></div></main>';
test('select only native active cards, dedup and follow observed pagination', () => {
    const r = parseContractorsListing(
        page(
            card(1) + card(1) + card(2, 'Archived', 'Ukončená') + '<a href="https://other.invalid">Other</a>',
            '/cz/nabizene-pozice?start=6',
        ),
    );
    expect(r).toEqual({ jobs: [{ url: url(1), title: 'Data Engineer' }], next: list + '?start=6' });
    expect(parseContractorsListing(page(card(1), 'https://other.invalid')).next).toBeNull();
    expect(() => parseContractorsListing('<h1>Access check</h1>')).toThrow('not recognized');
});
test('full body excludes external application/contact form; recruiter label not fabricated end employer', () => {
    const r = parseContractorsDetail(detail(), { url: url(1), title: 'Data Engineer' });
    expect(r).toMatchObject({
        title: 'Data Engineer',
        company: 'Contractors (recruitment agency)',
        location: 'Praha',
        salary: '5000 Kč/MD',
    });
    expect(r?.descriptionText).toContain('• Maintain data pipelines');
    expect(r?.descriptionText).toContain('Python & SQL.');
    expect(r?.descriptionText).not.toContain('Unrelated contact form');
    expect(parseContractorsDetail(detail('Other'), { url: url(1), title: 'Data Engineer' })).toBeNull();
    expect(
        parseContractorsDetail(detail('Data Engineer', 'Praha', 'Ukončená'), {
            url: url(1),
            title: 'Data Engineer',
        }),
    ).toBeNull();
    expect(
        parseContractorsDetail(
            detail('Data Engineer', 'Praha', 'Aktuální', '<h2>Co pozice obnáší</h2><p>Truncated...</p>'),
            { url: url(1), title: 'Data Engineer' },
        ),
    ).toMatchObject({
        descriptionState: 'partial',
        descriptionText: expect.stringContaining('Truncated...'),
    });
});
test('source limit is shared across pages after filter', async () => {
    const read = vi.fn(async (u: string) => {
        if (u === list) return page(card(1) + card(2), '/cz/nabizene-pozice?start=6');
        if (u === list + '?start=6') return page(card(2) + card(3));
        return detail('Data Engineer', u === url(1) ? 'Brno' : 'Praha');
    });
    const data = await runContractors(2, (o) => o.location === 'Praha', read);
    expect(data.map((x) => x.url)).toEqual([url(2), url(3)]);
    expect(read.mock.calls.filter(([u]) => u === url(2))).toHaveLength(1);
});
test('direct access refusal stops immediately', async () => {
    const f = vi.fn(async () => new Response('', { status: 403 }));
    vi.stubGlobal('fetch', f);
    try {
        await expect(runContractors(5, () => true)).rejects.toThrow('HTTP 403');
        expect(f).toHaveBeenCalledTimes(1);
        await expect(readContractorsHtml(base + '/api/')).rejects.toThrow('Unexpected Contractors');
        expect(f).toHaveBeenCalledTimes(1);
    } finally {
        vi.unstubAllGlobals();
    }
});
