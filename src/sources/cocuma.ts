import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';
import { canonicalId } from '../canonical.js';
import type { Discovery } from '../discovery.js';
import { fetchText } from './fetch.js';

/**
 * Parser for https://www.cocuma.cz/jobs/
 *
 * Server-rendered. Each job is an <a class="job-thumbnail"> card with:
 *   - p.job-thumbnail-company : company name
 *   - p.job-thumbnail-title   : job title
 *   - p.job-thumbnail-city    : city (title="Město")
 *   - href                    : /job/... or /s/... (Superjoby) relative link
 *
 * The site is searched by phrase (q) only. The city is not sent to the site:
 * the global Cities input (matchesCity) decides which offers are kept, the same
 * rule every other source uses.
 */
export const COCUMA_URL = 'https://www.cocuma.cz/jobs/';
const COCUMA_BASE = 'https://www.cocuma.cz';

export function parseCocumaListing(html: string, query: string): JobOffer[] {
    const $ = cheerio.load(html);
    const offers: JobOffer[] = [];

    $('a.job-thumbnail').each((_, el) => {
        const $el = $(el);
        const href = $el.attr('href');
        const title = $el.find('.job-thumbnail-title').first().text().replace(/\s+/g, ' ').trim();
        if (!title || !href) return;

        let url: string;
        try {
            url = new URL(href, COCUMA_BASE).toString();
        } catch {
            return;
        }
        const company = $el.find('.job-thumbnail-company').first().text().replace(/\s+/g, ' ').trim();
        const location = $el.find('.job-thumbnail-city').first().text().replace(/\s+/g, ' ').trim();

        offers.push({
            id: canonicalId(url),
            title,
            company: company || null,
            location: location || null,
            salary: null,
            url,
            source: 'cocuma.cz',
            query,
            scrapedAt: new Date().toISOString(),
        });
    });

    return offers;
}

/**
 * Builds the listing URL for a search phrase and page number.
 * Page 1 uses /jobs/ with the query parameter; later pages use /jobs/page/N/,
 * which is how the site links its own pagination. No city parameter is sent.
 */
export function cocumaListingUrl(query: string, page: number): string {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (page === 1) {
        return `${COCUMA_URL}?${params.toString()}`;
    }
    return `${COCUMA_BASE}/jobs/page/${page}/?${params.toString()}`;
}

/** Inspect every card on the configured pages without spending retained slots. */
export async function runCocuma(queries: string[], maxPages: number): Promise<Discovery> {
    const offers: JobOffer[] = [];
    let requests = 0,
        failures = 0,
        capped = false,
        unknown = false;
    for (const query of new Set(queries)) {
        for (let page = 1; page <= maxPages; page++) {
            requests++;
            try {
                const html = await fetchText(cocumaListingUrl(query, page));
                const rows = parseCocumaListing(html, query);
                if (!rows.length) {
                    unknown = true;
                    break;
                }
                offers.push(...rows);
                if (page === maxPages) capped = true;
            } catch {
                failures++;
                break;
            }
        }
    }
    const discovery = !requests
        ? 'no_queries'
        : failures
          ? offers.length
              ? 'partial_error'
              : 'failed'
          : unknown
            ? 'unrecognized'
            : capped
              ? 'budget_exhausted'
              : 'complete';
    return { offers, requests, discovery };
}
