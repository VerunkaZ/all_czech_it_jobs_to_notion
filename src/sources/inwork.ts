import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';
import { canonicalId } from '../canonical.js';
import { fetchTextViaProxy } from './fetch.js';

/**
 * Parser for https://www.inwork.cz/prace/vse/vse/vse/informacni-technologie/ (IT category, page 1 only).
 *
 * Server-rendered. Each offer is a link to a detail page with the path
 *   /prace/<kraj>/<okres>/<city>/<id>-<slug>/
 * The link text holds the title, a description, the company (bold) and a
 * "Ověřeno" badge. Location is read from the URL path. Salary is taken from
 * the title only when present; otherwise null.
 *
 * Page 1 is one fetch (about 20 offers). The category is loose (CNC, PLC and
 * production roles appear too), so the keyword filter in main.ts does the
 * relevance check.
 */
export const INWORK_URL = 'https://www.inwork.cz/prace/vse/vse/vse/informacni-technologie/';
const INWORK_BASE = 'https://www.inwork.cz';

// Detail links: /prace/<kraj>/<okres>/<city>/<numeric id>-<slug>/
const DETAIL_PATH_RE = /^\/prace\/[^/]+\/[^/]+\/[^/]+\/(\d+)-[^/]+\/?$/;
const MAX_TITLE_WORDS = 12;

const clean = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

export function parseInworkListing(html: string, query: string): JobOffer[] {
    const $ = cheerio.load(html);
    const offers: JobOffer[] = [];
    const seen = new Set<string>();

    $('a[href]').each((_, a) => {
        const href = $(a).attr('href') ?? '';
        let abs: URL;
        try {
            abs = new URL(href, INWORK_BASE);
        } catch {
            return;
        }
        const match = DETAIL_PATH_RE.exec(abs.pathname);
        if (!match) return;

        const url = abs.toString();
        if (seen.has(url)) return;
        seen.add(url);

        // Title: first words of the link text, the same approach as jobstack.ts.
        const words = clean($(a).text()).split(' ').filter(Boolean);
        const title = words.slice(0, MAX_TITLE_WORDS).join(' ');
        if (!title) return;

        const company = clean($(a).find('strong, b').first().text()) || null;

        // Path segments: [kraj, okres, city, id-slug]
        const segments = abs.pathname.split('/').filter(Boolean);
        const citySlug = segments[3] ?? segments[2];
        const location = citySlug ? citySlug.replace(/-/g, ' ') : null;

        const salaryMatch = /(\d[\d\s.,-]*\s*(?:Kč|CZK)[^\n]*)/i.exec(clean($(a).text()));
        const salary = salaryMatch ? clean(salaryMatch[1]).slice(0, 60) : null;

        offers.push({
            id: canonicalId(url),
            title,
            company,
            location,
            salary,
            url,
            source: 'inwork.cz',
            query,
            scrapedAt: new Date().toISOString(),
        });
    });

    return offers;
}

export async function runInwork(): Promise<JobOffer[]> {
    // Direct requests get HTTP 403 from inwork.cz, so the page is fetched through the Apify proxy.
    const html = await fetchTextViaProxy(INWORK_URL);
    return parseInworkListing(html, 'inwork.cz/it');
}
