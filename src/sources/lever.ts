import { load } from 'cheerio';
import { log } from 'apify';
import { canonicalId } from '../canonical.js';
import { readDescription } from '../description.js';
import type { JobOffer, LeverBoard } from '../types.js';

export const DEFAULT_LEVER_BOARDS: readonly LeverBoard[] = [
    { site: 'oddin', company: 'Oddin.gg', region: 'global' },
    { site: 'quantlane', company: 'Quantlane', region: 'global' },
    { site: 'ataccama', company: 'Ataccama', region: 'global' },
    { site: 'keboola', company: 'Keboola', region: 'global' },
    { site: 'integrators.cz', company: 'Integrators services a.s.', region: 'global' },
];

const BOARD_PAGE_SIZE = 50;
const MAX_BOARD_PAGES = 5;
const MAX_BOARDS = 20;
const MAX_BYTES = 5_000_000;
const SITE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const clean = (x: unknown): string => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '');
type Reader = (board: LeverBoard, skip: number) => Promise<unknown[]>;
type Row = Record<string, unknown>;
function record(x: unknown): Row | null {
    return x && typeof x === 'object' && !Array.isArray(x) ? (x as Row) : null;
}

function validatedBoards(value: readonly unknown[]): LeverBoard[] {
    if (!Array.isArray(value) || value.length > MAX_BOARDS)
        throw Error('Invalid Lever board list (maximum 20)');
    const result: LeverBoard[] = [],
        seen = new Set<string>();
    for (const entry of value) {
        const x = record(entry),
            site = clean(x?.site),
            company = clean(x?.company),
            region = x?.region;
        if (!SITE.test(site) || !company || company.length > 200 || (region !== 'global' && region !== 'eu'))
            throw Error('Invalid Lever board configuration');
        const key = region + ':' + site.toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            result.push({ site, company, region });
        }
    }
    return result;
}

const apiHost = (region: LeverBoard['region']) => (region === 'eu' ? 'api.eu.lever.co' : 'api.lever.co');
const jobsHost = (region: LeverBoard['region']) => (region === 'eu' ? 'jobs.eu.lever.co' : 'jobs.lever.co');
export function leverPageUrl(board: LeverBoard, skip: number): string {
    validatedBoards([board]);
    if (
        !Number.isSafeInteger(skip) ||
        skip < 0 ||
        skip >= BOARD_PAGE_SIZE * MAX_BOARD_PAGES ||
        skip % BOARD_PAGE_SIZE !== 0
    )
        throw Error('Invalid Lever page offset');
    return (
        'https://' +
        apiHost(board.region) +
        '/v0/postings/' +
        encodeURIComponent(board.site) +
        '?mode=json&limit=' +
        BOARD_PAGE_SIZE +
        '&skip=' +
        skip
    );
}

function htmlPlain(value: unknown): string {
    if (typeof value !== 'string' || !value.trim()) return '';
    const $ = load(value);
    $('script,style,noscript,nav,form,button,[hidden],[aria-hidden=true]').remove();
    $('br').replaceWith('\n');
    $('li').prepend('• ');
    $('p,div,h1,h2,h3,h4,h5,h6,li,ul,ol').append('\n');
    return $('body')
        .text()
        .replace(/\r\n?/g, '\n')
        .replace(/[\t ]*\n[\t ]*/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}
function section(html: unknown, plain: unknown): string {
    return htmlPlain(html) || (typeof plain === 'string' ? plain.replace(/\r\n?/g, '\n').trim() : '');
}

/**
 * Lever's description does not include structured lists or closing content.
 * Some legitimate published postings put their entire text in lists, with an empty description.
 */
function leverDescription(row: Row): Pick<JobOffer, 'descriptionText' | 'descriptionState'> {
    let incomplete =
        row.isTruncated === true ||
        row.descriptionTruncated === true ||
        row.truncated === true ||
        !Array.isArray(row.lists);
    const sections: string[] = [];
    const intro =
        section(row.description, row.descriptionPlain) ||
        [section(row.opening, row.openingPlain), section(row.descriptionBody, row.descriptionBodyPlain)]
            .filter(Boolean)
            .join('\n\n');
    if (intro) sections.push(intro);
    let substantiveList = false;
    for (const raw of Array.isArray(row.lists) ? row.lists : []) {
        const list = record(raw);
        if (
            !list ||
            typeof list.content !== 'string' ||
            (list.text !== undefined && typeof list.text !== 'string')
        ) {
            incomplete = true;
            continue;
        }
        const body = htmlPlain(list.content);
        if (!body) {
            if (clean(list.text)) incomplete = true;
            continue;
        }
        substantiveList = true;
        sections.push([clean(list.text), body].filter(Boolean).join('\n'));
    }
    if (!intro && !substantiveList) return { descriptionText: null, descriptionState: 'missing' };
    const closing = section(row.additional, row.additionalPlain);
    if (closing) sections.push(closing);
    const salaryText = section(row.salaryDescription, row.salaryDescriptionPlain);
    if (salaryText && !sections.includes(salaryText)) sections.push(salaryText);
    return readDescription(
        { description_text: sections.join('\n\n'), descriptionTruncated: incomplete },
        true,
    );
}
export function fullLeverDescription(row: Row): string | null {
    const result = leverDescription(row);
    return result.descriptionState === 'complete' ? (result.descriptionText ?? null) : null;
}

function salary(row: Row): string | null {
    const range = record(row.salaryRange);
    const min = range?.min,
        max = range?.max,
        currency = clean(range?.currency),
        interval = clean(range?.interval);
    if (
        typeof min === 'number' &&
        Number.isFinite(min) &&
        typeof max === 'number' &&
        Number.isFinite(max) &&
        min >= 0 &&
        max >= min &&
        currency
    ) {
        return [min === max ? String(min) : min + ' – ' + max, currency, interval].filter(Boolean).join(' ');
    }
    return clean(row.salaryDescriptionPlain) || null;
}

export function parseLeverPosting(raw: unknown, board: LeverBoard): JobOffer | null {
    const row = record(raw);
    if (!row) return null;
    const id = clean(row.id),
        title = clean(row.text),
        categories = record(row.categories);
    if (!UUID.test(id) || !title || !categories || typeof row.hostedUrl !== 'string') return null;
    try {
        const u = new URL(row.hostedUrl);
        const expected = '/' + board.site + '/' + id;
        if (
            u.protocol !== 'https:' ||
            u.hostname !== jobsHost(board.region) ||
            u.port ||
            u.username ||
            u.password ||
            u.pathname.replace(/\/$/, '') !== expected
        )
            return null;
    } catch {
        return null;
    }
    const url = 'https://' + jobsHost(board.region) + '/' + board.site + '/' + id;
    const locations = [
        clean(categories.location),
        ...(Array.isArray(categories.allLocations) ? categories.allLocations.map(clean) : []),
    ].filter(Boolean);
    const location =
        [...new Set(locations)].join(' / ') || (row.workplaceType === 'remote' ? 'Remote' : null);
    const description = leverDescription(row);
    return {
        id: canonicalId(url),
        source: 'lever.co',
        title,
        company: board.company,
        location,
        salary: salary(row),
        url,
        query: '',
        scrapedAt: new Date().toISOString(),
        ...description,
    };
}

/** Direct, public, read-only API. Stop on errors, redirects and oversize responses. */
export async function readLeverPage(board: LeverBoard, skip: number): Promise<unknown[]> {
    const url = leverPageUrl(board, skip);
    const response = await fetch(url, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: { Accept: 'application/json', 'User-Agent': 'all-czech-it-jobs-to-notion' },
    });
    if (!response.ok) throw Error('Lever HTTP ' + response.status);
    if (!response.headers.get('content-type')?.includes('application/json') || !response.body)
        throw Error('Unexpected Lever response type');
    const reader = response.body.getReader(),
        decoder = new TextDecoder();
    let bytes = 0,
        json = '';
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > MAX_BYTES) throw Error('Lever response too large');
            json += decoder.decode(value, { stream: true });
        }
        json += decoder.decode();
    } finally {
        await reader.cancel();
    }
    const rows: unknown = JSON.parse(json);
    if (!Array.isArray(rows) || rows.length > BOARD_PAGE_SIZE) throw Error('Unexpected Lever page shape');
    return rows;
}

/** One source cap across all boards, after the shared filters. No city or title is hardcoded in the API URL. */
export async function runLever(
    maxItems: number,
    accepts: (offer: JobOffer) => boolean,
    boards: readonly LeverBoard[] = DEFAULT_LEVER_BOARDS,
    read: Reader = readLeverPage,
): Promise<JobOffer[]> {
    const configured = validatedBoards(boards),
        cap = Math.max(0, Math.min(500, maxItems));
    const states = configured.map((board) => ({
        board,
        more: true,
        skip: 0,
        failed: false,
        offers: [] as JobOffer[],
    }));
    const seen = new Set<string>();
    let successful = 0;
    for (let page = 0; page < MAX_BOARD_PAGES; page++) {
        for (const state of states) {
            if (!state.more || state.offers.length >= cap) continue;
            try {
                const rows = await read(state.board, state.skip);
                if (!Array.isArray(rows) || rows.length > BOARD_PAGE_SIZE)
                    throw Error('Unexpected Lever page shape');
                successful++;
                state.skip += BOARD_PAGE_SIZE;
                state.more = rows.length === BOARD_PAGE_SIZE;
                for (const row of rows) {
                    const offer = parseLeverPosting(row, state.board);
                    if (!offer || seen.has(offer.id) || !accepts(offer)) continue;
                    seen.add(offer.id);
                    state.offers.push(offer);
                    if (state.offers.length >= cap) break;
                }
            } catch (error) {
                state.more = false;
                state.failed = true;
                log.warning(
                    'Lever board ' +
                        state.board.site +
                        ' failed: ' +
                        (error instanceof Error ? error.message : 'unknown error'),
                );
            }
        }
        if (states.reduce((n, x) => n + x.offers.length, 0) >= cap || !states.some((x) => x.more)) break;
    }
    if (cap > 0 && configured.length > 0 && successful === 0) throw Error('All Lever boards failed');
    const result: JobOffer[] = [];
    // Interleave board results so the first employer does not take the whole source budget.
    for (let i = 0; result.length < cap; i++) {
        let any = false;
        for (const state of states) {
            const offer = state.offers[i];
            if (offer) {
                any = true;
                result.push(offer);
                if (result.length === cap) break;
            }
        }
        if (!any) break;
    }
    return result;
}
