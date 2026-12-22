import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';
import { fetchText } from './fetch.js';

export const PRACE_BRIGADY_IT_URL = 'https://www.prace-brigady.cz/prace/it/';
const HOSTS = new Set(['www.prace-brigady.cz', 'prace-brigady.cz']);
const clean = (value: string): string => value.replace(/\s+/gu, ' ').trim();

export function parsePraceBrigadyListing(html: string): JobOffer[] {
    const $ = cheerio.load(html);
    const offers = new Map<string, JobOffer>();
    const scrapedAt = new Date().toISOString();
    $('div.jobOffer').each((_, card) => {
        const row = $(card);
        const link = row.find('a.jobOffer__title[href]').first();
        const href = link.attr('href');
        const title = clean(link.text());
        if (!href || !title) return;
        let destination: URL;
        try {
            destination = new URL(href, PRACE_BRIGADY_IT_URL);
        } catch {
            return;
        }
        if (
            destination.protocol !== 'https:' ||
            !HOSTS.has(destination.hostname) ||
            destination.username ||
            destination.password ||
            destination.port ||
            destination.pathname !== '/inzerat.php'
        )
            return;
        const ids = destination.searchParams.getAll('id');
        if (ids.length !== 1 || !/^[1-9]\d*$/u.test(ids[0]!)) return;
        const postingId = ids[0]!;
        const id = `prace-brigady.cz:${postingId}`;
        if (offers.has(id)) return;
        const city = clean(row.find('.jobOffer__value--city').first().text());
        const region = clean(row.find('.jobOffer__value--region').first().text());
        offers.set(id, {
            id,
            source: 'prace-brigady.cz',
            title,
            company: clean(row.find('.icon-company + .mr-2').first().text()) || null,
            location: city || region || null,
            salary: clean(row.find('.jobOffer__value--salary').first().text()) || null,
            url: `https://www.prace-brigady.cz/inzerat.php?id=${postingId}`,
            query: 'IT',
            scrapedAt,
        });
    });
    return [...offers.values()];
}

export async function runPraceBrigady(
    maxItems: number,
    fetchHtml: (url: string) => Promise<string> = fetchText,
): Promise<JobOffer[]> {
    if (!Number.isFinite(maxItems) || maxItems < 1) return [];
    return parsePraceBrigadyListing(await fetchHtml(PRACE_BRIGADY_IT_URL)).slice(0, maxItems);
}
