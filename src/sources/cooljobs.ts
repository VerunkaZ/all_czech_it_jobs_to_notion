import { extractPageDescription } from '../page-description.js';
import * as cheerio from 'cheerio';
import type { JobOffer } from '../types.js';
import { canonicalId } from '../canonical.js';
import { fetchText } from './fetch.js';

/**
 * Parser for https://www.cooljobs.eu/cz (IT jobs front page).
 *
 * Each job is a <content class="feed_item"> with data-code "p<number>" (position).
 * "a<number>" items are articles and are skipped. The title is in <h1>.
 * The feed supplies candidate URLs; the public detail provides the explicit location.
 *
 * Only the front page is read in this first version (about 7 positions).
 * "Načíst další" (load more) uses an AJAX token and is not followed yet.
 */
export const COOLJOBS_URL = 'https://www.cooljobs.eu/cz';
const COOLJOBS_BASE = 'https://www.cooljobs.eu';

type CooljobsCandidate = { offer: JobOffer; detail: string | null; number: string };

function readCooljobsFeed(html: string, query: string): CooljobsCandidate[] {
    const $ = cheerio.load(html);
    const offers: CooljobsCandidate[] = [];

    $('.feed_item').each((_, el) => {
        const code = $(el).attr('data-code') ?? '';
        if (!code.startsWith('p')) return;
        const number = code.slice(1);
        if (!/^\d+$/.test(number)) return;

        const title = $(el).find('h1').first().text().replace(/\s+/g, ' ').trim();
        if (!title) return;

        const url = `${COOLJOBS_BASE}/${number}`;
        const detailPaths = $(el)
            .find('a[href]')
            .toArray()
            .flatMap((link) => {
                const href = $(link).attr('href');
                if (!href) return [];
                try {
                    const target = new URL(href, COOLJOBS_URL + '/');
                    if (
                        target.origin !== COOLJOBS_BASE ||
                        target.username ||
                        target.password ||
                        target.search ||
                        target.hash
                    )
                        return [];
                    return /^\/cz\/[a-z0-9-]+\/\d+$/i.test(target.pathname) &&
                        target.pathname.endsWith('/' + number)
                        ? [target.href]
                        : [];
                } catch {
                    return [];
                }
            });
        const details = [...new Set(detailPaths)];
        offers.push({
            number,
            detail: details.length === 1 ? (details[0] ?? null) : null,
            offer: {
                id: canonicalId(url),
                title,
                company: null,
                location: null,
                salary: null,
                url,
                source: 'cooljobs.eu',
                query,
                scrapedAt: new Date().toISOString(),
            },
        });
    });

    return offers;
}

export function parseCooljobsFeed(html: string, query: string): JobOffer[] {
    return readCooljobsFeed(html, query).map(({ offer }) => offer);
}

const compact = (value: string): string => value.replace(/\s+/g, ' ').trim();
const titleKey = (value: string): string => compact(value).normalize('NFC').toLowerCase();

export function readCooljobsLocation(html: string, title: string, number: string): string | null {
    const $ = cheerio.load(html);
    const heading = compact($('h1').first().text()).match(/^(.*?)\s*\((\d+)\)$/);
    if (!heading || heading[2] !== number || titleKey(heading[1] ?? '') !== titleKey(title)) return null;
    const fields = $('.field > label').filter((_, label) =>
        /^(místo|miesto|location)$/iu.test(compact($(label).text())),
    );
    if (fields.length !== 1) return null;
    const value = compact(fields.first().siblings('div').first().text());
    return value && value.length <= 160 && !/^(?:[-–—]+|neuvedeno|n\/a)$/i.test(value) ? value : null;
}

async function getDetail(url: string): Promise<string> {
    const response = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(4500),
        headers: { Accept: 'text/html' },
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('html') || !response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let body = '',
        bytes = 0;
    try {
        for (;;) {
            const chunk = await reader.read();
            if (chunk.done) return body + decoder.decode();
            bytes += chunk.value.byteLength;
            if (bytes > 1_000_000) return '';
            body += decoder.decode(chunk.value, { stream: true });
        }
    } finally {
        await reader.cancel().catch(() => undefined);
    }
}

export async function runCooljobs(
    maxItems: number,
    accepts: (offer: JobOffer) => boolean = () => true,
): Promise<JobOffer[]> {
    // Bound detail requests independently from the accepted result limit: the first vacancy may be in another city.
    const unique = new Map<string, CooljobsCandidate>();
    for (const candidate of readCooljobsFeed(await fetchText(COOLJOBS_URL), 'cooljobs.eu/cz')) {
        const previous = unique.get(candidate.offer.id);
        if (!previous || (!previous.detail && candidate.detail)) unique.set(candidate.offer.id, candidate);
    }
    const candidates = [...unique.values()].slice(0, 12);
    const results: JobOffer[] = [];
    for (let i = 0; i < candidates.length && results.length < maxItems; i += 3) {
        const offers = await Promise.all(
            candidates.slice(i, i + 3).map(async ({ offer, detail, number }) => {
                if (!detail) return offer;
                try {
                    const body = await getDetail(detail);
                    const descriptionText = extractPageDescription(body, new URL(detail), offer.title);
                    return {
                        ...offer,
                        location: readCooljobsLocation(body, offer.title, number),
                        descriptionText,
                        ...(descriptionText ? { resolvedUrl: detail } : {}),
                    };
                } catch {
                    return offer;
                }
            }),
        );
        results.push(...offers.filter(accepts).slice(0, maxItems - results.length));
    }
    return results;
}
