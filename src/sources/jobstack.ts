import * as cheerio from 'cheerio';
import { log } from 'apify';
import type { JobOffer } from '../types.js';
import { canonicalId } from '../canonical.js';
import { fetchText } from './fetch.js';

/**
 * Parser for jobstack.it (IT jobs board).
 *
 * Server-rendered category pages such as https://www.jobstack.it/it-jobs/python-developer.
 * Each search term is mapped to one category slug. Each offer is a link to
 * /it-job/<category>/<id>. The link text holds title, tags, company, location and
 * salary together, so only the title is taken from it. Company, location and
 * salary stay null for now.
 *
 * Pages are read with ?page=N, up to MAX_PAGES_PER_CATEGORY per search term.
 */
export const JOBSTACK_CATEGORY_BY_QUERY: Record<string, string> = {
  'data engineer': 'specialista-data-bi-dwh-bigdata',
  'data analyst': 'analytik',
  'bi developer': 'specialista-data-bi-dwh-bigdata',
  'machine learning': 'specialista-data-bi-dwh-bigdata',
  python: 'python-developer',
};
const JOBSTACK_BASE = 'https://www.jobstack.it';
const MAX_PAGES_PER_CATEGORY = 2;

const clean = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

export function parseJobstackListing(html: string, query: string): JobOffer[] {
  const $ = cheerio.load(html);
  const offers: JobOffer[] = [];

  $('a[href*="/it-job/"]').each((_, el) => {
    const href = $(el).attr('href');
    const title = clean($(el).text()).split(' ').slice(0, 12).join(' ');
    if (!href || !title) return;

    const url = new URL(href, JOBSTACK_BASE).toString();
    offers.push({
      id: canonicalId(url),
      title,
      company: null,
      location: null,
      salary: null,
      url,
      source: 'jobstack.it',
      query,
      scrapedAt: new Date().toISOString(),
    });
  });

  return offers;
}

/**
 * Reads each category once per run. The first search term that maps to a category
 * labels its offers. Later terms that map to the same category are skipped and logged,
 * because they would only repeat the same offers. Terms with no mapping are logged as skipped too.
 */
export async function runJobstack(queries: string[], maxItems: number): Promise<JobOffer[]> {
  const all: JobOffer[] = [];
  const seen = new Set<string>();
  const labelByCategory = new Map<string, string>();

  for (const query of queries) {
    const key = query.toLowerCase().trim();
    const category = JOBSTACK_CATEGORY_BY_QUERY[key];
    if (!category) {
      log.info(`jobstack.it: no category for "${query}", skipped.`);
      continue;
    }
    if (labelByCategory.has(category)) {
      log.info(`jobstack.it: "${query}" shares category ${category} with "${labelByCategory.get(category)}", skipped.`);
      continue;
    }
    labelByCategory.set(category, query);

    const categoryOffers: JobOffer[] = [];
    for (let page = 1; page <= MAX_PAGES_PER_CATEGORY; page++) {
      const url = `${JOBSTACK_BASE}/it-jobs/${category}${page > 1 ? `?page=${page}` : ''}`;
      let html: string;
      try {
        html = await fetchText(url);
      } catch {
        break;
      }
      const pageOffers = parseJobstackListing(html, query);
      if (pageOffers.length === 0) break;
      categoryOffers.push(...pageOffers);
    }

    for (const offer of categoryOffers.slice(0, maxItems)) {
      if (seen.has(offer.url)) continue;
      seen.add(offer.url);
      all.push(offer);
    }
  }

  return all;
}
