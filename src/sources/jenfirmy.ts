import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';
import { fetchText } from './fetch.js';

export const JEN_FIRMY_URL = 'https://www.jenfirmy.cz/nabidky?subject%5B0%5D=101';
const HOSTS = new Set(['jenfirmy.cz', 'www.jenfirmy.cz']);
const DETAIL = /^\/nabidka\/([a-z0-9]{6})(?:\/[^/]+)?\/?$/iu;
const clean = (value: string): string => value.replace(/\s+/gu, ' ').trim();

export function parseJenFirmyListing(html: string): JobOffer[] {
    const $ = cheerio.load(html);
    const offers = new Map<string, JobOffer>();
    const scrapedAt = new Date().toISOString();
    $('.offer-cont').each((_, card) => {
        const row = $(card);
        const link = row.find('[data-cy="offer-card-link"][href]').first();
        const href = link.attr('href');
        const title = clean(link.text());
        if (!href || !title) return;
        let destination: URL;
        try {
            destination = new URL(href, JEN_FIRMY_URL);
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
        const id = `jenprace.cz:${code}`;
        if (offers.has(id)) return;
        destination.search = '';
        destination.hash = '';
        offers.set(id, {
            id,
            source: 'jenfirmy.cz',
            title,
            company: clean(row.find('a[href*="/firma/"]').first().text()) || null,
            location: clean(row.find('[data-cy="offer-card-locality"]').first().text()) || null,
            salary: clean(row.find('li.rewardLabel').first().text()) || null,
            url: destination.href,
            query: 'IT',
            scrapedAt,
        });
    });
    return [...offers.values()];
}

export async function runJenFirmy(
    maxItems: number,
    fetchHtml: (url: string) => Promise<string> = fetchText,
): Promise<JobOffer[]> {
    if (!Number.isFinite(maxItems) || maxItems < 1) return [];
    return parseJenFirmyListing(await fetchHtml(JEN_FIRMY_URL)).slice(0, maxItems);
}
