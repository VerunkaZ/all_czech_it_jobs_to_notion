import { load } from 'cheerio';
import { canonicalId } from '../canonical.js';
import type { JobOffer } from '../types.js';

export const ASOCIACE_AI_URL = 'https://asociace.ai/prace/';

const clean = (text: string): string => text.replace(/\s+/g, ' ').trim();

function associationPostingId(url: URL): string {
    const id = url.searchParams.get('id');
    if (id && (url.hostname === 'jobs.cz' || url.hostname.endsWith('.jobs.cz'))
        && url.pathname === '/detail-pozice' && /^\d+$/.test(id)) {
        return `jobs.cz:${id}`;
    }
    if (id && (url.hostname === 'accenture.com' || url.hostname.endsWith('.accenture.com'))
        && url.pathname.endsWith('/careers/jobdetails')) {
        return `${url.origin}${url.pathname}?id=${encodeURIComponent(id)}`;
    }
    return canonicalId(url.href);
}

export function parseAsociaceAiListing(html: string): JobOffer[] {
    const $ = load(html);
    const offers = new Map<string, JobOffer>();
    const scrapedAt = new Date().toISOString();

    $('main .elementor-widget-wrap').each((_, element) => {
        const card = $(element);
        const title = clean(card.find('.elementor-heading-title').first().text());
        const href = card.find('a.elementor-button[href]').filter((_, link) =>
            clean($(link).text()).toLocaleLowerCase('cs-CZ') === 'detail pozice',
        ).first().attr('href');
        if (!title || !href) return;

        let destination: URL;
        try {
            destination = new URL(href, ASOCIACE_AI_URL);
        } catch {
            return;
        }
        if (!['https:', 'http:'].includes(destination.protocol) || destination.username || destination.password) return;

        const url = destination.href;
        const id = associationPostingId(destination);
        if (!offers.has(id)) {
            offers.set(id, {
                id, source: 'asociace.ai', title, url,
                company: null, location: null, salary: null,
                query: '', scrapedAt,
            });
        }
    });
    return [...offers.values()];
}

export async function runAsociaceAi(
    fetchHtml: (url: string) => Promise<string>,
    maxItems: number,
    accepts: (offer: JobOffer) => boolean,
): Promise<JobOffer[]> {
    const offers = parseAsociaceAiListing(await fetchHtml(ASOCIACE_AI_URL));
    // Apply the shared filters before taking the first N so irrelevant cards don't eat the cap.
    return offers.filter(accepts).slice(0, maxItems);
}
