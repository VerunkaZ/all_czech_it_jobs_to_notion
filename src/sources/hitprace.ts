import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';

import { fetchText } from './fetch.js';

/**
 * Parser for hitprace.cz.
 *
 * One public nationwide profession page per configured search phrase;
 * missing profession pages are skipped. The shared Actor pipeline filters the returned offers.
 */
const BASE = 'https://www.hitprace.cz';
const clean = (s: string) => s.replace(/\s+/gu, ' ').trim();

export function hitPraceTargets(queries: string[]): Array<{ url: string; query: string }> {
  const targets = new Map<string, { url: string; query: string }>();
  for (const raw of queries) {
    const query = clean(raw);
    const slug = query.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
    if (!slug) continue;
    const url = `${BASE}/profese/${encodeURIComponent(slug)}/`;
    if (!targets.has(url)) targets.set(url, { url, query });
  }
  return [...targets.values()];
}

export function parseHitPraceListing(html: string, query: string): JobOffer[] {
  const $ = cheerio.load(html);
  const offers = new Map<string, JobOffer>();
  const scrapedAt = new Date().toISOString();
  $('.jobs-item[data-detail-url]').each((_, element) => {
    const card = $(element);
    const title = clean(card.find('.hp-ds-job__title a').first().text());
    const rawId = card.find('[data-job-id]').first().attr('data-job-id');
    const href = card.attr('data-detail-url');
    if (!title || !rawId || !/^[a-z0-9]+$/i.test(rawId) || !href) return;

    let destination: URL;
    try {
      destination = new URL(href, BASE);
    } catch {
      return;
    }
    if (destination.origin !== BASE || destination.username || destination.password
      || !destination.pathname.startsWith('/prace-detail/')
      || !destination.pathname.endsWith(`-${rawId}/`)) return;
    destination.search = '';
    destination.hash = '';

    const id = `hitprace.cz:${rawId}`;
    if (offers.has(id)) return;
    const meta = card.find('.hp-ds-job__meta').first();
    const org = meta.find('.hp-ds-ico--org').first();
    const orgText = org.get(0)?.next;
    const company = orgText?.type === 'text' ? clean(orgText.data) : '';
    offers.set(id, {
      id,
      source: 'hitprace.cz',
      title,
      company: company || null,
      location: clean(meta.find('[data-click-target="location"]').first().text()) || null,
      salary: clean(card.find('.hp-ds-job__pay').first().text()) || null,
      url: destination.href,
      query,
      scrapedAt,
    });
  });
  return [...offers.values()];
}

export async function runHitPrace(
  queries: string[],
  maxItems: number,
  fetchHtml: (url: string) => Promise<string> = fetchText,
): Promise<JobOffer[]> {
  const offers = new Map<string, JobOffer>();
  if (maxItems <= 0) return [];
  for (const { url, query } of hitPraceTargets(queries)) {
    let html: string;
    try {
      html = await fetchHtml(url);
    } catch (error) {
      // A custom search phrase may not have a public profession page.
      if (error instanceof Error && /^HTTP 404\b/.test(error.message)) continue;
      throw error;
    }
    for (const offer of parseHitPraceListing(html, query)) {
      if (!offers.has(offer.id)) offers.set(offer.id, offer);
      if (offers.size >= maxItems) return [...offers.values()];
    }
  }
  return [...offers.values()];
}
