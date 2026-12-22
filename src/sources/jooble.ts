import type { JobOffer } from '../types.js';

const ENDPOINT = 'https://cz.jooble.org/api/';
const clean = (value: unknown): string =>
    typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';

export function parseJoobleResults(value: unknown, query: string): JobOffer[] {
    const jobs = (value as { jobs?: unknown } | null)?.jobs;
    if (!Array.isArray(jobs)) throw new Error('Jooble: response has no jobs array.');
    const offers = new Map<string, JobOffer>();
    const scrapedAt = new Date().toISOString();
    for (const raw of jobs) {
        if (!raw || typeof raw !== 'object') continue;
        const row = raw as Record<string, unknown>;
        const code =
            typeof row.id === 'number' && Number.isSafeInteger(row.id) ? String(row.id) : clean(row.id);
        const title = clean(row.title);
        const link = clean(row.link);
        if (!/^[1-9]\d*$/u.test(code) || !title || !link) continue;
        let url: URL;
        try {
            url = new URL(link);
        } catch {
            continue;
        }
        if (
            url.protocol !== 'https:' ||
            !['cz.jooble.org', 'jooble.org', 'www.jooble.org'].includes(url.hostname) ||
            url.username ||
            url.password ||
            url.port
        )
            continue;
        const id = `cz.jooble.org:${code}`;
        if (offers.has(id)) continue;
        offers.set(id, {
            id,
            source: 'cz.jooble.org',
            title,
            company: clean(row.company) || null,
            location: clean(row.location) || null,
            salary: clean(row.salary) || null,
            url: url.href,
            query,
            scrapedAt,
        });
    }
    return [...offers.values()];
}

export async function runJooble(
    searchQueries: string[],
    maxItems: number,
    apiKey = process.env.JOOBLE_API_KEY,
    request: typeof fetch = fetch,
): Promise<JobOffer[]> {
    if (!Number.isFinite(maxItems) || maxItems < 1) return [];
    const key = apiKey?.trim();
    if (!key) throw new Error('Jooble: configure the Czech JOOBLE_API_KEY secret first.');
    const queries = [...new Set(searchQueries.map(clean).filter(Boolean))].slice(0, 5);
    if (!queries.length) return [];
    // One API request and only page one. Never log the request URL, which contains the key.
    const query = queries.join(', ');
    let response: Response;
    try {
        response = await request(ENDPOINT + encodeURIComponent(key), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ keywords: query, page: '1' }),
            redirect: 'error',
            signal: AbortSignal.timeout(15_000),
        });
    } catch {
        throw new Error('Jooble: request failed.');
    }
    if (!response.ok) throw new Error(`Jooble: HTTP ${response.status}.`);
    const value: unknown = await response.json().catch(() => {
        throw new Error('Jooble: invalid JSON response.');
    });
    return parseJoobleResults(value, query).slice(0, maxItems);
}
