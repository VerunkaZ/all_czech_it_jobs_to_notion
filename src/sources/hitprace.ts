import { load } from 'cheerio';
import type { JobOffer } from '../types.js';

const BASE = 'https://www.hitprace.cz';
const CITY_SLUGS = new Map([
    ['praha', 'praha'],
    ['prague', 'praha'],
    ['brno', 'brno'],
]);
const DEFAULT_CITIES = ['praha', 'brno'] as const;
const QUERIES = ['data-engineer', 'datovy-analytik'] as const;
const clean = (s: string) => s.replace(/\s+/gu, ' ').trim();
const fold = (s: string) => clean(s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase());

export function hitPraceTargets(cities: string[]): Array<{ url: string; query: string }> {
    const requested = cities.map(fold).filter(Boolean);
    const slugs = requested.length
        ? [
              ...new Set(
                  requested.flatMap((city) => {
                      const slug = CITY_SLUGS.get(city);
                      return slug ? [slug] : [];
                  }),
              ),
          ]
        : DEFAULT_CITIES;
    return slugs.flatMap((city) =>
        QUERIES.map((query) => ({ url: `${BASE}/prace/${city}/${query}/`, query })),
    );
}

export function isHitPraceDataTitle(title: string): boolean {
    const name = fold(title).replace(/[-/]+/g, ' ');
    return /\b(?:data engineer(?:ing)?|data analytics|data analysis|data analyst|data scientist|bi (?:analyti(?:k|c)[a-z]*|analyst|developer)|power bi|dwh|datov[a-z]* (?:analyti(?:k|c)[a-z]*|inzenyr[a-z]*))\b/.test(
        name,
    );
}

export function parseHitPraceListing(html: string, query: string): JobOffer[] {
    const $ = load(html);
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
        if (
            destination.origin !== BASE ||
            destination.username ||
            destination.password ||
            !destination.pathname.startsWith('/prace-detail/') ||
            !destination.pathname.endsWith(`-${rawId}/`)
        )
            return;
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
    fetchHtml: (url: string) => Promise<string>,
    cities: string[],
    maxItems: number,
    accepts: (offer: JobOffer) => boolean,
): Promise<JobOffer[]> {
    const offers = new Map<string, JobOffer>();
    for (const { url, query } of hitPraceTargets(cities)) {
        for (const offer of parseHitPraceListing(await fetchHtml(url), query)) {
            if (isHitPraceDataTitle(offer.title) && accepts(offer) && !offers.has(offer.id))
                offers.set(offer.id, offer);
        }
    }
    return [...offers.values()].slice(0, maxItems);
}
