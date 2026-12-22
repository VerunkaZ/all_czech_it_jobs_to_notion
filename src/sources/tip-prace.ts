import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';
import { fetchText } from './fetch.js';

export const TIP_PRACE_URL = 'https://tip-prace.cz/nabidky/hledam-data+analyst';
const HOSTS = new Set(['tip-prace.cz', 'www.tip-prace.cz']);
const DETAIL = /^\/inzerat\/([1-9]\d*)(?:\/[^/]+)?\/?$/iu;
const clean = (value: string): string => value.replace(/\s+/gu, ' ').trim();

export function parseTipPraceListing(html: string): JobOffer[] {
    const $ = cheerio.load(html);
    const offers = new Map<string, JobOffer>();
    const scrapedAt = new Date().toISOString();
    $('a[href^="/inzerat/"]').each((_, card) => {
        const row = $(card);
        const link = row;
        const href = link.attr('href');
        const title = clean(row.find('h3').first().text());
        if (!href || !title) return;
        let destination: URL;
        try {
            destination = new URL(href, TIP_PRACE_URL);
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
        const id = `tip-prace.cz:${code}`;
        if (offers.has(id)) return;
        destination.search = '';
        destination.hash = '';
        offers.set(id, {
            id,
            source: 'tip-prace.cz',
            title,
            company: clean(row.find('p.text-blue-700').first().text()) || null,
            location: clean(row.find('span.bg-blue-800').first().text()) || null,
            salary:
                clean(
                    row
                        .find('span.bg-tree-poppy-100')
                        .first()
                        .text()
                        .replace(/^\s*💰\s*/u, ''),
                ) || null,
            url: destination.href,
            query: 'data analyst',
            scrapedAt,
        });
    });
    return [...offers.values()];
}

export async function runTipPrace(
    maxItems: number,
    fetchHtml: (url: string) => Promise<string> = fetchText,
): Promise<JobOffer[]> {
    if (!Number.isFinite(maxItems) || maxItems < 1) return [];
    return parseTipPraceListing(await fetchHtml(TIP_PRACE_URL)).slice(0, maxItems);
}
