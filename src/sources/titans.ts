import { extractPageDescription } from '../page-description.js';
import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';
import { canonicalId } from '../canonical.js';
import { fetchText } from './fetch.js';

export const TITANS_LISTING_URL = 'https://www.titans.cz/cs/nabidky-prace';

const PROJECTS_LISTING_URL = 'https://join.titans.eu/cs?text=';

const BASE = 'https://www.titans.cz';
const PROJECTS_BASE = 'https://join.titans.eu';

/** Reads bounded listing/detail pages and caps only matching unique offers. */
export async function runTitans(
    maxItems: number,
    knownUrls: Set<string> = new Set(),
    accepts: (offer: JobOffer) => boolean = () => true,
): Promise<JobOffer[]> {
    const detailUrls = new Set<string>();
    const acceptedIds = new Set<string>();
    const offers: JobOffer[] = [];
    const detailBudget = Math.min(500, Math.max(60, maxItems * 2));
    let detailReads = 0;
    for (let page = 1; page <= 8 && offers.length < maxItems && detailReads < detailBudget; page++) {
        const jobsUrl =
            page === 1 ? TITANS_LISTING_URL : `${TITANS_LISTING_URL}?onlyOpen=0&type=2&pagenum=${page}`;
        const projectsUrl =
            page === 1
                ? PROJECTS_LISTING_URL
                : `https://join.titans.eu/cs?text=&onlyOpen=0&pagenum=${page}&type=1`;
        for (const url of [
            ...parseTitansListing(await fetchText(jobsUrl)),
            ...parseProjectsListing(await fetchText(projectsUrl)),
        ]) {
            if (offers.length >= maxItems || detailReads >= detailBudget) break;
            if (detailUrls.has(url) || knownUrls.has(url)) continue;
            detailUrls.add(url);
            detailReads++;
            const offer = parseTitansDetail(await fetchText(url), url);
            if (!offer || !accepts(offer) || acceptedIds.has(offer.id)) continue;
            offers.push(offer);
            acceptedIds.add(offer.id);
        }
    }
    return offers;
}

/**
 * Collects detail-page URLs from one listing page.
 * Detail pages look like /cs/nabidky-prace/<slug>-<refcode>.
 * The listing and filter links (with a query string or no slug) are skipped.
 */
export function parseProjectsListing(html: string): string[] {
    const $ = cheerio.load(html);
    const urls = new Set<string>();

    $('a[href*="join.titans.eu/cs/"], a[href^="/cs/"]').each((_, el) => {
        const href = $(el).attr('href');
        if (!href) return;
        const url = new URL(href, PROJECTS_BASE);
        url.search = '';
        url.hash = '';
        const slug = url.pathname.replace(/^\/cs\/?/, '');
        // A detail slug ends in a reference code such as 261111ACZ or 261120BSK.
        if (!/-\d{6}[A-Z]{3}$/.test(slug)) return;
        urls.add(url.toString());
    });

    return [...urls];
}

export function parseTitansListing(html: string): string[] {
    const $ = cheerio.load(html);
    const urls = new Set<string>();

    $('a[href*="/cs/nabidky-prace/"]').each((_, el) => {
        const href = $(el).attr('href');
        if (!href) return;
        const url = new URL(href, BASE);
        url.search = '';
        url.hash = '';
        const slug = url.pathname.replace(/^\/cs\/nabidky-prace\/?/, '');
        if (!slug || slug.includes('/')) return;
        urls.add(url.toString());
    });

    return [...urls];
}

/**
 * Parses one Titans detail page using its schema.org JobPosting JSON-LD block.
 * Returns null for offers that are already filled or cannot be read.
 */
export function parseTitansDetail(html: string, url: string): JobOffer | null {
    const $ = cheerio.load(html);

    // Filled offers carry the "Úspěšně obsazen" status. Skip them.
    if ($('body').text().includes('Úspěšně obsazen')) return null;

    let posting: any = null;
    $('script[type="application/ld+json"]').each((_, el) => {
        if (posting) return;
        try {
            const data = JSON.parse($(el).contents().text());
            const top = Array.isArray(data) ? data : [data];
            // The JobPosting sits inside @graph on the live pages, so look one level deeper.
            const list = top.flatMap((entry: any) =>
                Array.isArray(entry?.['@graph']) ? entry['@graph'] : [entry],
            );
            posting = list.find((entry: any) => entry?.['@type'] === 'JobPosting') ?? null;
        } catch {
            // Ignore blocks that are not valid JSON.
        }
    });
    if (!posting || !posting.title) return null;

    const location =
        posting.jobLocation?.address?.addressLocality ?? posting.jobLocation?.addressLocality ?? null;
    // The displayed "Odměna" range is already monthly. The JSON-LD value is a day rate on Join pages.
    const salary = displayedSalary($) ?? formatSalary(posting.baseSalary);
    const company = posting.hiringOrganization?.name ?? null;
    // Titans offers have a reference code (e.g. 261014DCZ) that is stable across runs.
    const reference = posting.identifier?.value;
    const id =
        typeof reference === 'string' && /^\d{6}[A-Z]{3}$/.test(reference)
            ? `titans.cz:${reference}`
            : canonicalId(url);

    return {
        id,
        source: 'titans.cz',
        title: String(posting.title).trim(),
        company: company ? String(company).trim() : null,
        location: location ? String(location).trim() : null,
        salary,
        url: `${url}`,
        query: String(reference),
        scrapedAt: new Date().toISOString(),
        descriptionText: extractPageDescription(html, new URL(url), String(posting.title).trim()),
    };
}

/**
 * Reads the monthly "Odměna" range shown on the page, e.g. "5 400 € - 6 000 €" or
 * "140 000 Kč - 200 000 Kč", and returns it as "<range> / měsíc".
 */
function displayedSalary($: cheerio.CheerioAPI): string | null {
    const text = $('body').text().replace(/\s+/g, ' ');
    const match = text.match(/Odměna\s+([\d\s]+)\s*(Kč|€)\s*-\s*([\d\s]+)\s*(Kč|€)\s*\/\s*měsíc/);
    if (!match) return null;
    const min = match[1].trim();
    const max = match[3].trim();
    const currency = match[2] === '€' ? 'EUR' : 'CZK';
    return `${min} - ${max} ${currency} / měsíc`;
}

/**
 * Formats the CZK monthly range. The JSON-LD unitText says "DAY", but the page
 * shows the amount per month, so the unit is not read from the JSON-LD.
 */
function formatSalary(baseSalary: any): string | null {
    const value = baseSalary?.value ?? baseSalary;
    const min = value?.minValue;
    const max = value?.maxValue;
    if (!min && !max) return null;
    const currency = value?.currency ?? baseSalary?.currency ?? 'CZK';
    const range = min && max ? `${min} - ${max}` : String(min ?? max);
    return `${range} ${currency} / měsíc`;
}
