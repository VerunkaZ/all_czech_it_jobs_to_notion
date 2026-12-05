import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';
import { canonicalId } from '../canonical.js';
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
 * Only page 1 is read in this first version.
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

    const url = new URL(href, COCUMA_BASE).toString();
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
 * Builds the listing URL for a search phrase, city and page number.
 * Page 1 uses /jobs/ with query parameters; later pages use /jobs/page/N/,
 * which is how the site links its own pagination.
 */
export function cocumaListingUrl(query: string, city: string | undefined, page: number): string {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (city) params.set('city', city);
  if (page === 1) {
    return `${COCUMA_URL}?${params.toString()}`;
  }
  return `${COCUMA_BASE}/jobs/page/${page}/?${params.toString()}`;
}

/**
 * Reads cocuma listing pages for each query and city. The site filters by
 * the search phrase (q) and city, so each query is sent to the site as well.
 * Pages 1 to maxPages are read per query and city. Offers are capped at
 * maxItems per query.
 */
export async function runCocuma(
  queries: string[],
  cities: string[],
  maxPages: number,
  maxItems: number,
): Promise<JobOffer[]> {
  const cityList: (string | undefined)[] = cities.length > 0 ? cities : [undefined];
  const all: JobOffer[] = [];
  for (const query of queries) {
    const seenUrls = new Set<string>();
    const perQuery: JobOffer[] = [];
    for (const city of cityList) {
      for (let page = 1; page <= maxPages; page++) {
        const html = await fetchText(cocumaListingUrl(query, city, page));
        const offers = parseCocumaListing(html, query).filter((o) => !seenUrls.has(o.url));
        if (offers.length === 0) break;
        for (const o of offers) {
          seenUrls.add(o.url);
          perQuery.push(o);
        }
      }
    }
    all.push(...perQuery.slice(0, maxItems));
  }
  return all;
}
