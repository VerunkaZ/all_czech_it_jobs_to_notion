import { safeSourceError, type Discovery } from './discovery.js';
import { Actor, log } from 'apify';
import type { JobOffer } from './types.js';
import { canonicalId } from './canonical.js';
import { readDescription, descriptionState } from './description.js';
import { extractPageDescription, extractEmployerDetailLink } from './page-description.js';
import { readPageFollowingOneRedirect } from './page-redirect.js';

// Store Actors used for each source. Their input and output schemas were
// checked with fetch-actor-details before writing this file.
const JOBS_CZ_ACTOR = 'shahidirfan/Jobs-cz-Scraper';
const PROFESIA_CZ_ACTOR = 'unfenced-group/profesia-cz-scraper';
const STARTUPJOBS_CZ_ACTOR = 'tsutseisoftware/startupjobs-scraper';
const LINKEDIN_JOBS_ACTOR = 'BHzefUZlZRKWxkTck';
const GLASSDOOR_JOBS_ACTOR = 't2FNNV3J6mvckgV2g';

/** Each child result is read with an explicit row and dataset-page budget. */
async function readSearch(
    actor: string,
    input: Record<string, unknown>,
    rows: number,
    pages: number,
    result: Discovery,
    map: (row: Record<string, unknown>) => JobOffer,
) {
    result.requests++;
    const run = await Actor.call(actor, input);
    if (run.status !== 'SUCCEEDED' || !run.defaultDatasetId) throw new Error('Child failed');
    const dataset = Actor.apifyClient.dataset(run.defaultDatasetId);
    let offset = 0;
    for (let page = 0; page < pages && offset < rows; page++) {
        const limit = rows - offset;
        result.datasetReads = (result.datasetReads ?? 0) + 1;
        const { items, total } = await dataset.listItems({ offset, limit });
        if (!Array.isArray(items) || (!items.length && total > offset))
            throw new Error('Invalid dataset page');
        for (const item of items.slice(0, limit)) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
                result.discovery = 'unrecognized';
                continue;
            }
            try {
                result.offers.push(map(item));
            } catch {
                result.discovery = 'unrecognized';
            }
        }
        offset += Math.min(limit, items.length);
        if (items.length > limit || offset === rows) return true;
        if (total === undefined || offset >= total) return false;
    }
    return true;
}

async function searchSeparately(
    source: 'jobs.cz' | 'profesia.cz',
    queries: string[],
    maxItems: number,
): Promise<Discovery> {
    const terms = [...new Set(queries)];
    const result: Discovery = { offers: [], requests: 0, datasetReads: 0, discovery: 'no_queries' };
    // Reserve one row per query when there are more searches than retained slots.
    let remaining = Math.max(maxItems, terms.length);
    let failed = false,
        capped = false;
    for (const [index, query] of terms.entries()) {
        const share = Math.ceil(remaining / (terms.length - index));
        const before = result.offers.length;
        const jobs = source === 'jobs.cz';
        try {
            const limited = await readSearch(
                jobs ? JOBS_CZ_ACTOR : PROFESIA_CZ_ACTOR,
                jobs
                    ? { keyword: query, results_wanted: share, collectDetails: false }
                    : { searchQuery: query, maxItems: share },
                share,
                1,
                result,
                (item) => ({ ...toOffer(source, item, '', query), query }),
            );
            remaining -= limited ? share : result.offers.length - before;
            if (limited) capped = true;
        } catch (error) {
            result.diagnostic = safeSourceError(error);
            remaining -= share;
            failed = true;
        }
    }
    if (terms.length && result.discovery !== 'unrecognized')
        result.discovery = failed
            ? result.offers.length
                ? 'partial_error'
                : 'failed'
            : capped
              ? 'budget_exhausted'
              : result.offers.length
                ? 'complete'
                : 'empty';
    return result;
}

export function runJobsCz(queries: string[], maxItems: number) {
    return searchSeparately('jobs.cz', queries, maxItems);
}

export function runProfesiaCz(queries: string[], maxItems: number) {
    return searchSeparately('profesia.cz', queries, maxItems);
}

export async function runStartupJobs(queries: string[], maxItems: number): Promise<Discovery> {
    const terms = [...new Set(queries)];
    const result: Discovery = { offers: [], requests: 0, datasetReads: 0, discovery: 'no_queries' };
    if (!terms.length) return result;
    try {
        const capped = await readSearch(
            STARTUPJOBS_CZ_ACTOR,
            {
                searchQueries: terms,
                maxItemsPerSearch: maxItems,
                includeDetails: false,
                includeCompanyInfo: false,
                includeEmployerRating: false,
                marketOverview: false,
                sendErrorReports: false,
            },
            terms.length * maxItems,
            terms.length,
            result,
            (item) => {
                const url = item.url ?? item.jobUrl ?? item.link;
                const title = item.title ?? item.position ?? item.name;
                if (typeof url !== 'string' || !url.trim() || typeof title !== 'string' || !title.trim()) {
                    throw new Error('Unrecognized StartupJobs row');
                }
                const offer = toStartupOffer(item, terms.join(', '));
                // Without a recognized term, per-query completeness cannot be proved.
                if (!terms.includes(offer.query)) result.discovery = 'unrecognized';
                return offer;
            },
        );
        if (result.discovery === 'unrecognized') return result;
        const counts = new Map<string, number>();
        for (const offer of result.offers) counts.set(offer.query, (counts.get(offer.query) ?? 0) + 1);
        result.discovery =
            capped || [...counts.values()].some((n) => n >= maxItems)
                ? 'budget_exhausted'
                : result.offers.length
                  ? 'complete'
                  : 'empty';
    } catch (error) {
        result.diagnostic = safeSourceError(error);
        result.discovery = result.offers.length ? 'partial_error' : 'failed';
    }
    return result;
}

/**
 * LinkedIn's Store Actor accepts one title and location per run, so run each
 * query in each configured city. With no cities, search across Czech Republic.
 */
export async function runLinkedInJobs(queries: string[], maxItems: number, cities: string[]): Promise<JobOffer[]> {
    const offers: JobOffer[] = [];
    const locations = cities.length > 0 ? cities : ['Czech Republic'];

    for (const query of queries) {
        for (const location of locations) {
            const remaining = maxItems - offers.length;
            if (remaining <= 0) return offers;
            const run = await Actor.call(LINKEDIN_JOBS_ACTOR, {
                titles: [query], locations: [location], rows: remaining,
                companyProfile: false, enrichCompany: false,
            });
            const items = await readDataset(run.defaultDatasetId);
            log.info(`linkedin.com "${query}" in "${location}": ${items.length} items from ${LINKEDIN_JOBS_ACTOR}`);
            for (const item of items) {
                const offer = toOffer('linkedin.com', item, '', query);
                if (offer.url && !offers.some((existing) => existing.id === offer.id)) offers.push(offer);
                if (offers.length >= maxItems) return offers;
            }
        }
    }

    return offers;
}

/**
 * Glassdoor's Store Actor accepts one keyword and location per run.
 */
export async function runGlassdoorJobs(
    queries: string[],
    maxItems: number,
    cities: string[],
): Promise<JobOffer[]> {
    const offers: JobOffer[] = [];
    const locations = cities.length > 0 ? cities : ['Czech Republic'];

    for (const query of queries) {
        for (const location of locations) {
            const remaining = maxItems - offers.length;
            if (remaining <= 0) return offers;
            const run = await Actor.call(GLASSDOOR_JOBS_ACTOR, {
                keyword: query,
                maxItems: remaining,
                baseUrl: 'https://www.glassdoor.com',
                location,
            });
            const items = await readDataset(run.defaultDatasetId);
            log.info(
                `glassdoor.com "${query}" in "${location}": ${items.length} items from ${GLASSDOOR_JOBS_ACTOR}`,
            );
            for (const item of items) {
                const offer = toGlassdoorOffer(item, query);
                if (offer.url && !offers.some((existing) => existing.id === offer.id)) offers.push(offer);
                if (offers.length >= maxItems) return offers;
            }
        }
    }

    return offers;
}

function toGlassdoorOffer(item: any, query: string): JobOffer {
    return toOffer(
        'glassdoor.com',
        {
            ...item,
            title: item.title ?? item.jobTitle ?? item.position ?? item.name,
            company: item.company ?? item.companyName ?? item.employer ?? item.employerName,
            location: item.location ?? item.city ?? item.locationName,
            salary: item.salary ?? item.salaryText,
        },
        item.url ?? item.jobUrl ?? item.link ?? '',
        query,
    );
}

function toStartupOffer(item: any, fallbackQuery: string): JobOffer {
    const url: string = String(item.url ?? item.jobUrl ?? item.link ?? '');
    const text = (v: unknown): string | null => {
        if (v === null || v === undefined || v === '') return null;
        if (typeof v === 'object') return JSON.stringify(v);
        return String(v);
    };
    return {
        id: `startupjobs.cz:${url}`,
        source: 'startupjobs.cz',
        title: text(item.title ?? item.position ?? item.name) ?? '',
        company: text(item.company ?? item.companyName ?? item.employer),
        location: text(item.location ?? item.city ?? item.town),
        salary: text(item.salary ?? item.salaryText),
        url,
        query: text(item.query ?? item.keyword) ?? fallbackQuery,
        scrapedAt: new Date().toISOString(),
        ...readDescription(item),
    };
}

async function readDataset(datasetId: string): Promise<any[]> {
    const { items } = await Actor.apifyClient.dataset(datasetId).listItems();
    return items;
}

/**
 * Maps a raw item from a store Actor into our JobOffer shape.
 * Field names differ per Actor, so this reads the common candidates.
 */
function toOffer(source: JobOffer['source'], item: any, fallbackUrl: string, query: string): JobOffer {
    const url: string = item.url ?? item.jobUrl ?? item.link ?? fallbackUrl;
    const title: string = item.title ?? item.position ?? item.name ?? '';
    // Jobs.cz detail pages sometimes return "Detail pozice | <company>" as the company.
    const rawCompany: string | null = item.company ?? item.companyName ?? item.employer ?? null;
    const cleaned = rawCompany ? rawCompany.replace(/^Detail pozice\s*\|\s*/, '').trim() : '';
    // Placeholder text like "...kde jinde." is not a company name.
    const company = cleaned && !cleaned.startsWith('...') ? cleaned : null;
    return {
        id: canonicalId(url),
        source,
        title,
        company,
        location: item.location ?? item.city ?? null,
        salary: item.salary ?? item.salaryText ?? null,
        url,
        query: item.query ?? query,
        scrapedAt: new Date().toISOString(),
        ...readDescription(item),
    };
}
/** Fetch every public offer detail and follow at most one redirect. No scripts, cookies, or credentials. */
export async function enrichOffersForNotion(offers: JobOffer[]): Promise<JobOffer[]> {
    const { Resolver } = await import('node:dns/promises');
    const { request } = await import('node:https');
    const { BlockList, isIP } = await import('node:net');
    const blockedV4 = new BlockList();
    for (const [address, bits] of [
        ['0.0.0.0', 8],
        ['10.0.0.0', 8],
        ['100.64.0.0', 10],
        ['127.0.0.0', 8],
        ['169.254.0.0', 16],
        ['172.16.0.0', 12],
        ['192.0.0.0', 24],
        ['192.0.2.0', 24],
        ['192.88.99.0', 24],
        ['192.168.0.0', 16],
        ['198.18.0.0', 15],
        ['198.51.100.0', 24],
        ['203.0.113.0', 24],
        ['224.0.0.0', 3],
    ] as const)
        blockedV4.addSubnet(address, bits, 'ipv4');
    const globalV6 = new BlockList();
    globalV6.addSubnet('2000::', 3, 'ipv6');
    const blockedV6 = new BlockList();
    for (const [address, bits] of [
        ['2001::', 23],
        ['2001:db8::', 32],
        ['2002::', 16],
        ['3fff::', 20],
    ] as const)
        blockedV6.addSubnet(address, bits, 'ipv6');

    const resolver = new Resolver({ timeout: 1800, tries: 1 });
    const blockedOrigins = new Set<string>();
    const dns = new Map<string, Promise<string | undefined>>();
    const results = new Array<JobOffer>(offers.length);
    const counts = { complete: 0, partial: 0, missing: 0, redirects: 0, secondRedirect: 0, refused: 0 };
    const maxBytes = 2_000_000;
    const validUrl = (u: URL): boolean =>
        u.protocol === 'https:' &&
        !u.port &&
        !u.username &&
        !u.password &&
        u.hostname.includes('.') &&
        !u.hostname.endsWith('.') &&
        !isIP(u.hostname) &&
        !u.hostname.startsWith('[') &&
        !/(?:^|\.)(?:indeed\.com|linkedin\.com|glassdoor\.com|inwork\.cz|tip-prace\.cz|hitprace\.cz)$/i.test(
            u.hostname,
        ) &&
        !/\.(?:localhost|local|internal|onion|test|invalid)$/.test(u.hostname);

    function resolvePublic(host: string) {
        let pending = dns.get(host);
        if (!pending) {
            pending = Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]).then(
                (answers) => {
                    const addresses = answers.flatMap((a) => (a.status === 'fulfilled' ? a.value : []));
                    if (
                        !addresses.length ||
                        addresses.some((a) =>
                            isIP(a) === 4
                                ? blockedV4.check(a, 'ipv4')
                                : isIP(a) !== 6 || !globalV6.check(a, 'ipv6') || blockedV6.check(a, 'ipv6'),
                        )
                    )
                        return undefined;
                    return addresses[0];
                },
            );
            dns.set(host, pending);
        }
        return pending;
    }

    async function readPage(url: URL): Promise<{ status: number; location?: string; html?: string }> {
        if (!validUrl(url) || blockedOrigins.has(url.origin)) return { status: 0 };
        const pinned = await resolvePublic(url.hostname);
        if (!pinned || blockedOrigins.has(url.origin)) return { status: 0 };
        const family = isIP(pinned) as 4 | 6;
        return new Promise((resolve, reject) => {
            const req = request(
                url,
                {
                    agent: false,
                    family,
                    signal: AbortSignal.timeout(7000),
                    // Use the validated address without a second DNS lookup, while retaining TLS hostname verification.
                    lookup: (_host, _options, callback) => callback(null, pinned, family),
                    headers: {
                        Accept: 'text/html',
                        'Accept-Encoding': 'identity',
                        'User-Agent': 'all-czech-it-jobs-to-notion',
                    },
                },
                (res) => {
                    const status = res.statusCode ?? 0;
                    if ([401, 403, 429].includes(status)) blockedOrigins.add(url.origin);
                    if (
                        status !== 200 ||
                        !res.headers['content-type']?.toLowerCase().includes('text/html') ||
                        (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')
                    ) {
                        res.destroy();
                        resolve({ status, location: res.headers.location });
                        return;
                    }
                    const chunks: Buffer[] = [];
                    let size = 0;
                    res.on('data', (chunk: Buffer) => {
                        size += chunk.length;
                        if (size > maxBytes) {
                            res.destroy();
                            resolve({ status });
                        } else chunks.push(chunk);
                    });
                    res.once('end', () => resolve({ status, html: Buffer.concat(chunks).toString('utf8') }));
                    res.once('error', reject);
                    res.once('aborted', () => reject(new Error('Incomplete response')));
                },
            );
            req.once('error', reject);
            req.end();
        });
    }

    let next = 0;
    await Promise.all(
        Array.from({ length: Math.min(3, offers.length) }, async () => {
            while (next < offers.length) {
                const index = next++;
                const offer = offers[index];
                const copy = {
                    ...offer,
                    descriptionText: offer.descriptionText ?? null,
                    descriptionState: descriptionState(offer),
                };
                results[index] = copy;
                // A source-native description needs no second source-page request. Manual imports and restricted origins are never probed here.
                if (copy.descriptionState === 'complete') {
                    counts.complete++;
                    continue;
                }
                if (
                    [
                        'indeed.com',
                        'linkedin.com',
                        'glassdoor.com',
                        'inwork.cz',
                        'tip-prace.cz',
                        'hitprace.cz',
                    ].includes(offer.source)
                ) {
                    counts[copy.descriptionState === 'partial' ? 'partial' : 'missing']++;
                    continue;
                }
                try {
                    let url = new URL(offer.url);
                    if (
                        offer.source === 'jobs.cz' &&
                        ['www.jobs.cz', 'jobs.cz'].includes(url.hostname) &&
                        validUrl(url) &&
                        /^\/rpd\/\d+$/.test(url.pathname)
                    )
                        url.pathname += '/';
                    const fetched = await readPageFollowingOneRedirect(url, readPage);
                    url = fetched.url;
                    const { page } = fetched;
                    if (fetched.redirected) counts.redirects++;
                    if (fetched.secondRedirect) counts.secondRedirect++;
                    if (!page.status || [401, 403, 429].includes(page.status)) counts.refused++;
                    if (page.html) {
                        const extracted = extractPageDescription(page.html, url, offer.title);
                        if (extracted) {
                            copy.descriptionText = extracted;
                            copy.descriptionState = 'complete';
                            if (fetched.redirected) copy.resolvedUrl = url.href;
                        } else {
                            const fragment = extractPageDescription(page.html, url, offer.title, true);
                            if (fragment && fragment.length > (copy.descriptionText?.length ?? 0)) {
                                copy.descriptionText = fragment;
                                copy.descriptionState = 'partial';
                            }
                        }
                        if (!extracted && !fetched.redirected) {
                            const linked = extractEmployerDetailLink(page.html, url, offer.title);
                            // This explicit destination consumes the same one-hop budget; no further redirect.
                            if (linked) {
                                const detail = await readPage(linked);
                                if (detail.html) {
                                    const text = extractPageDescription(detail.html, linked, offer.title);
                                    if (text) {
                                        copy.descriptionText = text;
                                        copy.descriptionState = 'complete';
                                        copy.resolvedUrl = linked.href;
                                    } else {
                                        const fragment = extractPageDescription(
                                            detail.html,
                                            linked,
                                            offer.title,
                                            true,
                                        );
                                        if (
                                            fragment &&
                                            fragment.length > (copy.descriptionText?.length ?? 0)
                                        ) {
                                            copy.descriptionText = fragment;
                                            copy.descriptionState = 'partial';
                                        }
                                    }
                                }
                            }
                        }
                    }
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    log.warning(`NOTION_DESCRIPTION ${offer.source} "${offer.title}": ${message}`);
                }
                counts[descriptionState(copy)]++;
            }
        }),
    );
    log.info('NOTION_DESCRIPTION ' + JSON.stringify(counts));
    return results;
}
