import { load } from 'cheerio';
import { log } from 'apify';
import { canonicalId } from '../canonical.js';
import { readDescription, readFullDescription } from '../description.js';
import type { GreenhouseBoard, JobOffer } from '../types.js';

export const DEFAULT_GREENHOUSE_BOARDS: readonly GreenhouseBoard[] = [
    { token: 'similarweb', company: 'Similarweb' },
    { token: 'purestorage', company: 'Everpure' },
    { token: 'secondfoundation', company: 'Second Foundation Tech a.s.' },
    { token: 'bloomreach', company: 'Bloomreach' },
    { token: 'capco', company: 'Capco' },
];

const TOKEN = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
const PUBLIC_JOB_HOSTS = new Set([
    'job-boards.greenhouse.io',
    'job-boards.eu.greenhouse.io',
    'boards.greenhouse.io',
]);
const API_HOST = 'https://boards-api.greenhouse.io';
const MAX_BOARDS = 20,
    MAX_ROWS = 2000,
    MAX_BYTES = 20_000_000;
type Row = Record<string, unknown>;
type Reader = (board: GreenhouseBoard) => Promise<unknown[]>;
const clean = (x: unknown): string => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '');
function record(x: unknown): Row | null {
    return x && typeof x === 'object' && !Array.isArray(x) ? (x as Row) : null;
}
function boardsOf(input: readonly unknown[]): GreenhouseBoard[] {
    if (!Array.isArray(input) || input.length > MAX_BOARDS)
        throw Error('Invalid Greenhouse board list (maximum 20)');
    const result: GreenhouseBoard[] = [],
        seen = new Set<string>();
    for (const entry of input) {
        const x = record(entry),
            token = clean(x?.token),
            company = clean(x?.company);
        if (!TOKEN.test(token) || !company || company.length > 200 || token.toLowerCase() === 'internal')
            throw Error('Invalid public Greenhouse board configuration');
        if (!seen.has(token)) {
            seen.add(token);
            result.push({ token, company });
        }
    }
    return result;
}
export function greenhouseBoardUrl(board: GreenhouseBoard): string {
    const validated = boardsOf([board])[0];
    return API_HOST + '/v1/boards/' + encodeURIComponent(validated.token) + '/jobs?content=true';
}

/** The API's content is full post-level HTML with board intro and conclusion, often entity-encoded. */
export function greenhouseDescription(value: unknown, includePartial = false): string | null {
    if (typeof value !== 'string' || !value.trim()) return null;
    let html = value;
    // Unescape an encoded HTML document once. Do not treat literal escaped text in a real HTML block as markup.
    if (
        !/<\/?(?:p|div|li|ul|ol|h[1-6]|br|span|table)\b/i.test(html) &&
        /(?:&lt;|&#60;|&#x3c;)\s*\/?(?:p|div|li|ul|ol|h[1-6]|br|span|table)\b/i.test(html)
    ) {
        html = load(html)('body').text();
    }
    const $ = load(html);
    $('script,style,noscript,nav,form,button,[hidden],[aria-hidden=true]').remove();
    $('br').replaceWith('\n');
    $('li').prepend('• ');
    $('p,div,h1,h2,h3,h4,h5,h6,li,ul,ol,tr,td,th').append('\n');
    const raw = {
        description_text: $('body')
            .text()
            .replace(/\r\n?/g, '\n')
            .replace(/[\t ]*\n[\t ]*/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim(),
    };
    return includePartial ? (readDescription(raw, true).descriptionText ?? null) : readFullDescription(raw);
}
function postedUrl(raw: unknown, board: GreenhouseBoard, id: number): string | null {
    if (typeof raw !== 'string') return null;
    try {
        const u = new URL(raw);
        if (
            u.protocol !== 'https:' ||
            !PUBLIC_JOB_HOSTS.has(u.hostname) ||
            u.port ||
            u.username ||
            u.password ||
            u.pathname.replace(/\/$/, '') !== '/' + board.token + '/jobs/' + id
        )
            return null;
        return u.origin + '/' + board.token + '/jobs/' + id;
    } catch {
        return null;
    }
}
export function parseGreenhousePosting(raw: unknown, board: GreenhouseBoard): JobOffer | null {
    const row = record(raw);
    if (!row || row.internal_job_id === null) return null;
    const id = row.id,
        title = clean(row.title);
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || !title) return null;
    const url = postedUrl(row.absolute_url, board, id);
    if (!url) return null;
    const primary = clean(record(row.location)?.name);
    // The API's offices belong to this job post (not the whole company's office directory).
    // Include explicit alternative offices; a stated exclusive primary location takes precedence.
    const offices = Array.isArray(row.offices)
        ? row.offices
              .map((x) => {
                  const office = record(x);
                  return clean(office?.location) || clean(office?.name);
              })
              .filter(Boolean)
        : [];
    const exclusive =
        /(?:^|[^\p{L}])(?:only|exclusively|restricted to|pouze|výhradně|jen)(?:$|[^\p{L}])/iu.test(primary);
    const location =
        [...new Set([primary, ...(exclusive ? [] : offices)].filter(Boolean))].join(' / ') || null;
    const description = readDescription(
        { ...row, description_text: greenhouseDescription(row.content, true) },
        true,
    );
    return {
        id: canonicalId(url),
        source: 'greenhouse.io',
        title,
        company: clean(row.company_name) || board.company,
        location,
        salary: null,
        url,
        query: '',
        scrapedAt: new Date().toISOString(),
        ...description,
    };
}

/** Greenhouse list API returns the entire board in one JSON response; no guessed pagination or private endpoints. */
export async function readGreenhouseBoard(board: GreenhouseBoard): Promise<unknown[]> {
    const response = await fetch(greenhouseBoardUrl(board), {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
        headers: { Accept: 'application/json', 'User-Agent': 'all-czech-it-jobs-to-notion' },
    });
    if (!response.ok) throw Error('Greenhouse HTTP ' + response.status);
    if (!response.headers.get('content-type')?.includes('application/json') || !response.body)
        throw Error('Unexpected Greenhouse response type');
    const reader = response.body.getReader(),
        decoder = new TextDecoder();
    let bytes = 0,
        json = '';
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > MAX_BYTES) throw Error('Greenhouse response too large');
            json += decoder.decode(value, { stream: true });
        }
        json += decoder.decode();
    } finally {
        await reader.cancel();
    }
    const payload = record(JSON.parse(json)),
        rows = payload?.jobs,
        total = record(payload?.meta)?.total;
    if (!Array.isArray(rows) || rows.length > MAX_ROWS || typeof total !== 'number' || total !== rows.length)
        throw Error('Unexpected or incomplete Greenhouse board shape');
    return rows;
}

/** One source cap across all configured employer boards; shared city/title filters applied before capping. */
export async function runGreenhouse(
    maxItems: number,
    accepts: (offer: JobOffer) => boolean,
    boards: readonly GreenhouseBoard[] = DEFAULT_GREENHOUSE_BOARDS,
    read: Reader = readGreenhouseBoard,
): Promise<JobOffer[]> {
    const configured = boardsOf(boards),
        cap = Math.max(0, Math.min(500, maxItems));
    if (!cap) return [];
    const groups: JobOffer[][] = [],
        seen = new Set<string>();
    let successful = 0;
    for (const board of configured) {
        const offers: JobOffer[] = [];
        try {
            const rows = await read(board);
            if (!Array.isArray(rows) || rows.length > MAX_ROWS)
                throw Error('Unexpected Greenhouse board shape');
            successful++;
            for (const row of rows) {
                const offer = parseGreenhousePosting(row, board);
                if (!offer || seen.has(offer.id) || !accepts(offer)) continue;
                seen.add(offer.id);
                offers.push(offer);
                if (offers.length >= cap) break;
            }
        } catch (error) {
            log.warning(
                'Greenhouse board ' +
                    board.token +
                    ' failed: ' +
                    (error instanceof Error ? error.message : 'unknown error'),
            );
        }
        groups.push(offers);
    }
    if (configured.length && successful === 0) throw Error('All Greenhouse boards failed');
    const result: JobOffer[] = [];
    for (let i = 0; result.length < cap; i++) {
        let any = false;
        for (const group of groups) {
            if (group[i]) {
                any = true;
                result.push(group[i]);
                if (result.length === cap) break;
            }
        }
        if (!any) break;
    }
    return result;
}
