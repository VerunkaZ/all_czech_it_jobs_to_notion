import { expect, test, vi } from 'vitest';
import { parseItjobsRss, parseItjobsDetail, runItjobs, readItjobs } from '../src/sources/itjobs.js';
import {
    parseManpowerListing,
    parseManpowerDetail,
    runManpower,
    readManpower,
} from '../src/sources/manpowerit.js';
const itBase = 'https://www.itjobs.cz/cz/volna-mista-v-it/';
const manBase = 'https://www.manpowerit.cz/hledam-praci/';
const rss = (i: number, title = 'Data Engineer') =>
    `<item><title>${title}</title><description>Preview only</description><link>${itBase}${i}/</link><guid>${i}</guid></item>`;
const feed = (...items: string[]) =>
    '<rss><channel><title>ITjobs.cz</title>' + items.join('') + '</channel></rss>';
const itDetail = (
    i: number,
    title = 'Data Engineer',
    location = 'Brno',
) => `<div id="job-refnum"><strong>${i}</strong></div><h1><span>${title}</span></h1>
<p id="kpopis">Intro</p><div class="job-texts"><h2>Popis</h2><p>Full work</p><ul><li>SQL</li></ul></div>
<div class="job-texts"><h2>Požadavky</h2><p>Full requirements</p></div><div class="job-texts"><h2>Nabídka</h2><p>Complete benefits</p></div>
<table class="nostyle"><tr><td>Lokalita</td><td>${location}</td></tr><tr><td>Kontaktní osoba</td><td>EXCLUDED PERSON</td></tr></table>
<table class="nostyle"><tr><td>Lokalita</td><td>${location}</td></tr></table><footer>EXCLUDED FOOTER</footer>`;
const manUrl = (i: number) => manBase + 'detail-pozice/?id_position=' + i;
const manEntry = (i: number, title = 'Data Engineer') =>
    `<div class="vacancies-list-item"><h2><a href="${manUrl(i)}">${title}</a></h2></div>`;
const listing = (...items: string[]) =>
    '<main><article><p>Nalezeno 32 pracovních nabídek</p>' + items.join('') + '</article></main>';
const manDetail = (
    i: number,
    title = 'Data Engineer',
    location = 'Brno',
) => `<main><article><h2 class="profile-title">${title}</h2><p class="profile-reference"><a href="/hledam-praci/reakce/?id_position=${i}">Apply</a></p>
<div class="profile-responsibilities"><p>Introduction</p><p>POPIS POZICE</p><ul><li>Full work</li></ul><p>PROFIL KANDIDÁTA</p><ul><li>SQL</li></ul><p>NABÍZÍME</p><ul><li>Full benefits</li><li>Místo práce: ${location}, alternativně Ostrava.</li></ul></div>
<div class="profile-location-wrapper"><li>${location}</li></div><div class="profile-recruitment-wrapper">EXCLUDED CONTACT</div></article></main>`;
test('ITjobs uses native RSS id/link; duplicates and foreign URLs excluded', () => {
    const jobs = parseItjobsRss(
        feed(
            rss(111),
            rss(111),
            rss(112),
            rss(113).replace('https://www.itjobs.cz', 'https://example.test'),
            rss(114).replace('<guid>114', '<guid>999'),
        ),
    );
    expect(jobs.map((x) => x.id)).toEqual(['111', '112']);
    expect(() => parseItjobsRss('<html>unrelated</html>')).toThrow();
});
test('ITjobs full detail includes all three sections, preserves RSS identity through slug, excludes contact and preview', () => {
    const c = parseItjobsRss(feed(rss(111)))[0],
        r = parseItjobsDetail(itDetail(111), c, itBase + '111-data-engineer/')!;
    expect(r.id).toBe('itjobs.cz:111');
    expect(r.location).toBe('Brno');
    expect(r.descriptionText).toContain('• SQL');
    expect(r.descriptionText).toContain('Full requirements');
    expect(r.descriptionText).toContain('Complete benefits');
    expect(r.descriptionText).not.toContain('EXCLUDED');
    expect(r.descriptionText).not.toContain('Preview only');
    expect(parseItjobsDetail(itDetail(111).replace('Požadavky', 'Unknown'), c, c.url)).toBeNull();
    expect(parseItjobsDetail(itDetail(112), c, itBase + '112-other/')).toBeNull();
});
test('ITjobs one cap is applied after shared filter and the RSS detail identity is unique', async () => {
    const reader = vi.fn(async (url: string) =>
        url.endsWith('/rss/')
            ? { url, body: feed(rss(111), rss(112), rss(113)) }
            : {
                  url,
                  body: itDetail(
                      Number(url.match(/(\d+)\/$/)?.[1]),
                      'Data Engineer',
                      url.includes('111') ? 'Praha' : 'Brno',
                  ),
              },
    );
    const r = await runItjobs(1, (o) => o.location === 'Brno', reader);
    expect(r.map((x) => x.id)).toEqual(['itjobs.cz:112']);
    expect(reader).toHaveBeenCalledTimes(3);
});
test('Manpower native query IDs remain different, no apply/favorite/form links', () => {
    const a = parseManpowerListing(
        listing(
            manEntry(111),
            manEntry(111),
            manEntry(112),
            '<div class="vacancies-list-item"><h2><a href="/hledam-praci/reakce/?id_position=999">Fake</a></h2></div>',
        ),
    );
    expect(a.jobs.map((x) => x.id)).toEqual(['111', '112']);
    expect(() => parseManpowerListing('<html/>')).toThrow();
    const r = a.jobs.map((c) => parseManpowerDetail(manDetail(Number(c.id)), c, c.url)!);
    expect(r.map((x) => x.id)).toEqual(['manpowerit.cz:111', 'manpowerit.cz:112']);
    expect(r[0].url).toContain('id_position=111');
    expect(r[0].descriptionText).toContain('Full benefits');
    expect(r[0].descriptionText).not.toContain('EXCLUDED CONTACT');
    expect(r[0].location).toContain('alternativně Ostrava');
    expect(parseManpowerDetail(manDetail(999), a.jobs[0], a.jobs[0].url)).toBeNull();
});
test('Manpower follows only observed page URLs, uses shared filter and cap', async () => {
    const page2 = manBase + '?idnumber=2www.manpowerit.cz/hledam-praci/';
    const reader = vi.fn(async (url: string) => ({
        url,
        body:
            url === manBase
                ? listing(
                      manEntry(111),
                      '<nav><a href="' + page2 + '">2</a><a href="https://example.test/">3</a></nav>',
                  )
                : url === page2
                  ? listing(manEntry(112), manEntry(112), manEntry(113))
                  : manDetail(
                        Number(new URL(url).searchParams.get('id_position')),
                        'Data Engineer',
                        url.endsWith('111') ? 'Praha' : 'Brno',
                    ),
    }));
    const r = await runManpower(1, (o) => o.location?.startsWith('Brno') === true, reader);
    expect(r.map((x) => x.id)).toEqual(['manpowerit.cz:112']);
    expect(reader).toHaveBeenCalledTimes(4);
});
test('Transport: 403 aborts, cross-host and mismatched identity redirects stop; same native identity redirect succeeds', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
        fetch.mockResolvedValueOnce(new Response('refused', { status: 403 }));
        await expect(readManpower(manUrl(111))).rejects.toThrow('403');
        fetch.mockResolvedValueOnce(
            new Response(null, { status: 302, headers: { location: 'https://example.test/' } }),
        );
        await expect(readItjobs(itBase + '111/')).rejects.toThrow('redirect');
        fetch.mockResolvedValueOnce(
            new Response(null, { status: 302, headers: { location: itBase + '112-other/' } }),
        );
        await expect(readItjobs(itBase + '111/')).rejects.toThrow('redirect');
        fetch.mockResolvedValueOnce(
            new Response(null, { status: 301, headers: { location: itBase + '111-data-engineer/' } }),
        );
        fetch.mockResolvedValueOnce(
            new Response('<p>detail</p>', { headers: { 'content-type': 'text/html' } }),
        );
        expect(await readItjobs(itBase + '111/')).toEqual({
            url: itBase + '111-data-engineer/',
            body: '<p>detail</p>',
        });
        await expect(
            readManpower('https://www.manpowerit.cz/favorites/addfavorites.php?favid=111'),
        ).rejects.toThrow('Unexpected');
        expect(fetch).toHaveBeenCalledTimes(5);
    } finally {
        vi.unstubAllGlobals();
    }
});

test('ITjobs preserves a recognized subset of description sections as partial with the same verified vacancy ID', () => {
    const c = parseItjobsRss(feed(rss(111)))[0];
    const subset = itDetail(111).replace(
        '<div class="job-texts"><h2>Nabídka</h2><p>Complete benefits</p></div>',
        '',
    );
    const result = parseItjobsDetail(subset, c, c.url);
    expect(result).toMatchObject({
        id: 'itjobs.cz:111',
        descriptionState: 'partial',
        descriptionText: expect.stringContaining('Full requirements'),
    });
});
