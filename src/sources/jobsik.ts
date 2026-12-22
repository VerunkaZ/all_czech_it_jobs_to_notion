import type { Discovery } from '../discovery.js';
import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';
import { canonicalId } from '../canonical.js';
import { fetchText } from './fetch.js';

/**
 * Parser for https://www.jobsik.cz/volna-pracovni-mista/it/ (IT category, all pages).
 *
 * Server-rendered. Each offer is a div.job-item with:
 *   h2.job-item__title a          title and /nabidka-<number>/ URL
 *   span.job-item__place          city or district
 *   span.job-item__company        company (may include the address on new lines)
 *   span.job-item__salary         salary text, only when published
 *
 * Pages are read by following ?paginator-page=N until a page has no offers
 * or no link to the next page. Offers are deduplicated by URL across pages.
 */
export const JOBSIK_URL = 'https://www.jobsik.cz/volna-pracovni-mista/it/';
const JOBSIK_BASE = 'https://www.jobsik.cz';

// Safety guard against a broken pagination loop. Not a result limit.
const MAX_PAGES_GUARD = 100;

const clean = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

export function parseJobsikListing(html: string, query: string): JobOffer[] {
    const $ = cheerio.load(html);
    const offers: JobOffer[] = [];

    $('div.job-item').each((_, el) => {
        const link = $(el).find('h2.job-item__title a[href*="/nabidka-"]').first();
        const href = link.attr('href');
        const title = clean(link.text());
        if (!href || !title) return;

        const url = new URL(href, JOBSIK_BASE).toString();

        // Company can carry the street address on following lines; keep the first line only.
        const companyFirstLine = $(el).find('.job-item__company').text().split('\n')[0];
        const company = clean(companyFirstLine) || null;
        const location = clean($(el).find('.job-item__place').text()) || null;
        const salary = clean($(el).find('.job-item__salary').text()) || null;

        offers.push({
            id: canonicalId(url),
            title,
            company,
            location,
            salary,
            url,
            source: 'jobsik.cz',
            query,
            scrapedAt: new Date().toISOString(),
        });
    });

    return offers;
}

/** Returns the URL of the next page if the page links to one, else null. */
export function nextJobsikPageUrl(html: string, pageNumber: number): string | null {
    const $ = cheerio.load(html);
    for (const link of $('a[href*="paginator-page="]').toArray()) {
        try {
            const next = new URL($(link).attr('href') ?? '', JOBSIK_URL);
            if (
                next.origin === JOBSIK_BASE &&
                !next.username &&
                !next.password &&
                next.searchParams.get('paginator-page') === String(pageNumber + 1)
            )
                return next.href;
        } catch {
            continue;
        }
    }
    return null;
}

export async function runJobsik(maxItems: number, accepts: (offer: JobOffer) => boolean): Promise<Discovery> {
    const offers: JobOffer[] = [];
    const accepted = new Set<string>();
    let url: string | null = JOBSIK_URL;
    let requests = 0;
    while (url && requests < MAX_PAGES_GUARD && accepted.size < maxItems) {
        requests++;
        try {
            const html = await fetchText(url);
            const rows = parseJobsikListing(html, 'jobsik.cz/it');
            if (!rows.length) return { offers, requests, discovery: 'unrecognized' };
            for (const offer of rows) {
                offers.push(offer);
                if (accepts(offer)) accepted.add(offer.id);
            }
            url = nextJobsikPageUrl(html, requests);
        } catch {
            return { offers, requests, discovery: offers.length ? 'partial_error' : 'failed' };
        }
    }
    return { offers, requests, discovery: url ? 'budget_exhausted' : 'complete' };
}
