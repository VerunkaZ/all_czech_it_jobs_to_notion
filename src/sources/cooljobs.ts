import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';
import { canonicalId } from '../canonical.js';
import { fetchText } from './fetch.js';

/**
 * Parser for https://www.cooljobs.eu/cz (IT jobs front page).
 *
 * Each job is a <content class="feed_item"> with data-code "p<number>" (position).
 * "a<number>" items are articles and are skipped. The title is in <h1>.
 * Company, location and salary are not in the feed, so they are null.
 *
 * Only the front page is read in this first version (about 7 positions).
 * "Načíst další" (load more) uses an AJAX token and is not followed yet.
 */
export const COOLJOBS_URL = 'https://www.cooljobs.eu/cz';
const COOLJOBS_BASE = 'https://www.cooljobs.eu';

export function parseCooljobsFeed(html: string, query: string): JobOffer[] {
  const $ = cheerio.load(html);
  const offers: JobOffer[] = [];

  $('.feed_item').each((_, el) => {
    const code = $(el).attr('data-code') ?? '';
    if (!code.startsWith('p')) return;
    const number = code.slice(1);
    if (!/^\d+$/.test(number)) return;

    const title = $(el).find('h1').first().text().replace(/\s+/g, ' ').trim();
    if (!title) return;

    const url = `${COOLJOBS_BASE}/${number}`;
    offers.push({
      id: canonicalId(url),
      title,
      company: null,
      location: null,
      salary: null,
      url,
      source: 'cooljobs.eu',
      query,
      scrapedAt: new Date().toISOString(),
    });
  });

  return offers;
}

export async function runCooljobs(maxItems: number): Promise<JobOffer[]> {
  const html = await fetchText(COOLJOBS_URL);
  return parseCooljobsFeed(html, 'cooljobs.eu/cz').slice(0, maxItems);
}
