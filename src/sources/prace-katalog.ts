import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';
import { fetchText } from './fetch.js';

export const PRACE_KATALOG_URL = 'https://prace.katalog.cz/informacni-technologie/';
const HOSTS = new Set(['prace.katalog.cz']);
const DETAIL = /^\/nabidka-prace\/(?:[^/]+-)?([1-9]\d*)\/?$/iu;
const clean = (value: string): string => value.replace(/\s+/gu, ' ').trim();

export function parsePraceKatalogListing(html: string): JobOffer[] {
    const $ = cheerio.load(html);
    const offers = new Map<string, JobOffer>();
    const scrapedAt = new Date().toISOString();
    $('div.job').each((_, card) => {
        const row = $(card);
        const link = row.find('h3 a[href*="/nabidka-prace/"]').first();
        const href = link.attr('href');
        const title = clean(link.text());
        if (!href || !title) return;
        let destination: URL;
        try {
            destination = new URL(href, PRACE_KATALOG_URL);
        } catch {
            return;
        }
        if (
            destination.protocol !== 'https:' ||
            !HOSTS.has(destination.hostname) ||
            destination.username ||
            destination.password ||
            destination.port
        )
            return;
        const code = DETAIL.exec(destination.pathname)?.[1]?.toLowerCase();
        if (!code) return;
        const id = `prace.katalog.cz:${code}`;
        if (offers.has(id)) return;
        destination.search = '';
        destination.hash = '';
        offers.set(id, {
            id,
            source: 'prace.katalog.cz',
            title,
            company: clean(row.find('span[title="Zaměstnavatel"] a').first().text()) || null,
            location: clean(row.find('span[title="Lokalita"]').first().text()) || null,
            salary: clean(row.find('.job-mzda').first().text()) || null,
            url: destination.href,
            query: 'IT',
            scrapedAt,
        });
    });
    return [...offers.values()];
}

export async function runPraceKatalog(
    maxItems: number,
    fetchHtml: (url: string) => Promise<string> = fetchText,
): Promise<JobOffer[]> {
    if (!Number.isFinite(maxItems) || maxItems < 1) return [];
    return parsePraceKatalogListing(await fetchHtml(PRACE_KATALOG_URL)).slice(0, maxItems);
}
