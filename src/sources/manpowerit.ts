import { load } from 'cheerio';
import { readDescription } from '../description.js';
import type { JobOffer } from '../types.js';
import { readPublicPage, type PublicReader } from './native-public-read.js';

const ORIGIN = 'https://www.manpowerit.cz',
    LIST = ORIGIN + '/hledam-praci/';
const DETAIL_PATH = '/hledam-praci/detail-pozice/';
const clean = (x: string) =>
    x
        .replace(/[\uE000-\uF8FF]/gu, '')
        .replace(/\s+/gu, ' ')
        .trim();
type Candidate = { id: string; title: string; url: string };
function detailUrl(href: string): URL | null {
    try {
        const u = new URL(href, ORIGIN);
        return u.origin === ORIGIN &&
            !u.username &&
            !u.password &&
            !u.hash &&
            u.pathname === DETAIL_PATH &&
            /^\?id_position=\d{1,12}$/.test(u.search)
            ? u
            : null;
    } catch {
        return null;
    }
}
function listUrl(href: string): URL | null {
    try {
        const u = new URL(href, LIST);
        return u.origin === ORIGIN &&
            !u.username &&
            !u.password &&
            !u.hash &&
            u.pathname === '/hledam-praci/' &&
            (!u.search || /^\?idnumber=[1-9]\d?(?:www\.manpowerit\.cz\/hledam-praci\/)?$/.test(u.search))
            ? u
            : null;
    } catch {
        return null;
    }
}
export function parseManpowerListing(html: string): { jobs: Candidate[]; pages: string[] } {
    const $ = load(html);
    if (
        !$('main article').length ||
        !$('main article p')
            .toArray()
            .some((el) => /Nalezeno\s+\d+\s+pracovních nabídek/i.test(clean($(el).text())))
    ) {
        throw new Error('Unrecognized Manpower IT listing');
    }
    const seen = new Set<string>(),
        jobs: Candidate[] = [];
    for (const anchor of $('main .vacancies-list-item h2 > a[href]').toArray()) {
        const url = detailUrl($(anchor).attr('href') ?? ''),
            title = clean($(anchor).text());
        const id = url?.searchParams.get('id_position');
        if (!url || !id || !title || seen.has(id)) continue;
        seen.add(id);
        jobs.push({ id, title, url: url.href });
    }
    // Follow only observed numeric pagination paths; do not generate filters or touch action URLs.
    const pages = $('main nav a[href]')
        .toArray()
        .filter((el) => /^\d+$/.test(clean($(el).text())))
        .map((el) => listUrl($(el).attr('href') ?? '')?.href)
        .filter((x): x is string => !!x);
    return { jobs, pages: [...new Set(pages)] };
}

export function parseManpowerDetail(html: string, candidate: Candidate, finalUrl: string): JobOffer | null {
    const url = detailUrl(finalUrl);
    if (!url || url.href !== candidate.url || url.searchParams.get('id_position') !== candidate.id)
        return null;
    const $ = load(html);
    const root = $('main article'),
        title = root.find('h2.profile-title'),
        body = root.find('.profile-responsibilities');
    const apply = root.find('.profile-reference a[href]');
    if (
        root.length !== 1 ||
        title.length !== 1 ||
        clean(title.text()) !== candidate.title ||
        body.length !== 1 ||
        apply.length !== 1 ||
        apply.attr('href') !== '/hledam-praci/reakce/?id_position=' + candidate.id
    )
        return null;
    if (!body.find('p,li').length || body.find('form').length) return null;
    const locations = root
        .find('.profile-location-wrapper li')
        .toArray()
        .map((el) => clean($(el).text()))
        .filter(Boolean);
    // A native detail may list an explicit alternative workplace within the body.
    const alternatives = body
        .find('li')
        .toArray()
        .map((el) => clean($(el).text()))
        .filter((x) => /^Místo práce:\s*/i.test(x))
        .map((x) => x.replace(/^Místo práce:\s*/i, ''));
    const location = [
        ...new Set([
            ...locations,
            ...alternatives,
            ...(/\b(?:full[- ]remote|100\s*%\s*remote)\b/i.test(candidate.title) ? ['Remote'] : []),
        ]),
    ].join(' / ');
    if (!locations.length) return null;
    const content = body.clone();
    content
        .find(
            'script,style,noscript,nav,[hidden],[aria-hidden=true],form,button,a[href^="mailto:"],a[href^="tel:"]',
        )
        .remove();
    content.find('br').replaceWith('\n');
    content.find('li').prepend('• ');
    content.find('p,h2,h3,h4,li,ul,ol').append('\n');
    const description = readDescription(
        {
            description_text: content
                .text()
                .replace(/[\uE000-\uF8FF]/gu, '')
                .replace(/\r\n?/g, '\n')
                .replace(/[\t ]+/g, ' ')
                .replace(/[\t ]*\n[\t ]*/g, '\n')
                .replace(/\n{3,}/g, '\n\n')
                .trim(),
        },
        true,
    );
    return {
        id: 'manpowerit.cz:' + candidate.id,
        source: 'manpowerit.cz',
        title: candidate.title,
        company: 'Manpower IT (recruitment agency)',
        location,
        salary: null,
        url: url.href,
        query: '',
        scrapedAt: new Date().toISOString(),
        ...description,
    };
}

export const readManpower: PublicReader = (url) =>
    readPublicPage(url, (u) => !!detailUrl(u.href) || !!listUrl(u.href), /text\/html/i);
export async function runManpower(
    maxItems: number,
    accepts: (offer: JobOffer) => boolean,
    read: PublicReader = readManpower,
): Promise<JobOffer[]> {
    const cap = Math.max(0, Math.min(500, maxItems)),
        offers: JobOffer[] = [],
        seen = new Set<string>(),
        pages = new Set<string>();
    const pending = [LIST];
    let checked = 0;
    while (pending.length && pages.size < 5 && offers.length < cap) {
        const url = pending.shift()!;
        if (pages.has(url)) continue;
        pages.add(url);
        const page = await read(url);
        if (page.url !== url) throw new Error('Unexpected Manpower listing URL');
        const listing = parseManpowerListing(page.body);
        pending.push(...listing.pages.filter((x) => !pages.has(x) && !pending.includes(x)));
        for (const candidate of listing.jobs) {
            if (seen.has(candidate.id)) continue;
            seen.add(candidate.id);
            if (++checked > 60) return offers;
            const detail = await read(candidate.url);
            const offer = parseManpowerDetail(detail.body, candidate, detail.url);
            if (offer && accepts(offer)) offers.push(offer);
            if (offers.length >= cap) return offers;
        }
    }
    return offers;
}
