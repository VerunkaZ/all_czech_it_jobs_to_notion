import { load } from 'cheerio';
import type { JobOffer } from '../types.js';

export const JENPRACE_IT_URL = 'https://www.jenprace.cz/nabidky/informatika';
const OFFER_PATH = /^\/nabidka\/([a-z0-9]+)(?:\/[^/]+)?\/?$/i;

const clean = (text: string): string => text.replace(/\s+/g, ' ').trim();

export function parseJenPraceListing(html: string): JobOffer[] {
    const $ = load(html);
    const offers = new Map<string, JobOffer>();
    const scrapedAt = new Date().toISOString();

    $('article[data-cy^="offer-slug-"]').each((_, element) => {
        const card = $(element);
        const link = card.find('a[data-cy="offer-link-label"][href]').first();
        const href = link.attr('href');
        const title = clean(link.find('.offer-link').first().text());
        if (!href || !title) return;

        let destination: URL;
        try {
            destination = new URL(href, JENPRACE_IT_URL);
        } catch {
            return;
        }
        if (
            destination.protocol !== 'https:' ||
            !['jenprace.cz', 'www.jenprace.cz'].includes(destination.hostname) ||
            destination.username ||
            destination.password ||
            destination.port
        )
            return;
        const code = OFFER_PATH.exec(destination.pathname)?.[1];
        if (!code) return;
        destination.search = '';
        destination.hash = '';

        const id = `jenprace.cz:${code}`;
        if (offers.has(id)) return;
        const company = card.find('[data-cy="offer-ownership-company"]').first().clone();
        company.find('.separator').remove();
        offers.set(id, {
            id,
            source: 'jenprace.cz',
            title,
            company: clean(company.text()) || null,
            location: clean(card.find('[data-cy="offer-locality"]').first().text()) || null,
            salary: clean(card.find('[data-cy="offer-label-reward"]').first().text()) || null,
            url: destination.href,
            query: 'informatika',
            scrapedAt,
        });
    });

    return [...offers.values()];
}

export async function runJenPrace(
    fetchHtml: (url: string) => Promise<string>,
    maxItems: number,
    accepts: (offer: JobOffer) => boolean,
): Promise<JobOffer[]> {
    const offers = parseJenPraceListing(await fetchHtml(JENPRACE_IT_URL));
    // Only the first public listing is read; the result cap is applied after filtering.
    return offers.filter(accepts).slice(0, maxItems);
}
