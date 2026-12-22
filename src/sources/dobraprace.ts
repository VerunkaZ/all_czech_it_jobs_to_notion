import { load } from 'cheerio';
import type { JobOffer } from '../types.js';

export const DOBRAPRACE_IT_URL = 'https://www.dobraprace.cz/informacni-technologie/';

const clean = (text: string): string => text.replace(/\s+/g, ' ').trim();

export function parseDobraPraceListing(html: string): JobOffer[] {
    const $ = load(html);
    const offers = new Map<string, JobOffer>();
    const scrapedAt = new Date().toISOString();
    $('.jobOffer').each((_, element) => {
        const card = $(element);
        const link = card.find('a.joboffer__title[href]').first();
        const href = link.attr('href');
        const title = clean(link.text());
        if (!href || !title) return;

        let destination: URL;
        try {
            destination = new URL(href, DOBRAPRACE_IT_URL);
        } catch {
            return;
        }
        if (
            destination.protocol !== 'https:' ||
            !['dobraprace.cz', 'www.dobraprace.cz'].includes(destination.hostname) ||
            destination.username ||
            destination.password ||
            destination.port
        )
            return;
        const code = /^\/(\d+)-[^/]+\.html$/.exec(destination.pathname)?.[1];
        if (!code) return;
        destination.search = '';
        destination.hash = '';

        const id = `dobraprace.cz:${code}`;
        if (offers.has(id)) return;
        offers.set(id, {
            id,
            source: 'dobraprace.cz',
            title,
            // This is the advertiser named on the card, not necessarily the end employer.
            company: clean(card.find('.joboffer__zadavatel').first().text()) || null,
            location: clean(card.find('.joboffer__region').first().text()) || null,
            salary: clean(card.find('.joboffer__wage-wrap').first().text()) || null,
            url: destination.href,
            query: 'informacni-technologie',
            scrapedAt,
        });
    });
    return [...offers.values()];
}

export async function runDobraPrace(
    fetchHtml: (url: string) => Promise<string>,
    maxItems: number,
    accepts: (offer: JobOffer) => boolean,
): Promise<JobOffer[]> {
    const offers = parseDobraPraceListing(await fetchHtml(DOBRAPRACE_IT_URL));
    // Read one public page; cap the filtered results, not the raw listing.
    return offers.filter(accepts).slice(0, maxItems);
}
