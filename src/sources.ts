import { Actor, log } from 'apify';
import type { JobOffer } from './types.js';
import { canonicalId } from './canonical.js';
import { readFullDescription } from './description.js';

// Store Actors used for each source. Their input and output schemas were
// checked with fetch-actor-details before writing this file.
const JOBS_CZ_ACTOR = 'shahidirfan/Jobs-cz-Scraper';
const PROFESIA_CZ_ACTOR = 'unfenced-group/profesia-cz-scraper';
const STARTUPJOBS_CZ_ACTOR = 'tsutseisoftware/startupjobs-scraper';
const LINKEDIN_JOBS_ACTOR = 'BHzefUZlZRKWxkTck';

/**
 * Jobs.cz takes one keyword per run, so run it once per query.
 * Results are mapped into our common JobOffer shape.
 */
export async function runJobsCz(queries: string[], maxItems: number): Promise<JobOffer[]> {
    const offers: JobOffer[] = [];

    for (const query of queries) {
        const remaining = maxItems - offers.length;
        if (remaining <= 0) break;
        const run = await Actor.call(JOBS_CZ_ACTOR, { keyword: query, results_wanted: remaining, collectDetails: false });
        const items = await readDataset(run.defaultDatasetId);
        log.info(`jobs.cz "${query}": ${items.length} items from ${JOBS_CZ_ACTOR}`);
        for (const item of items) {
            const offer = toOffer('jobs.cz', item, item.url ?? '', query);
            if (offer.url && !offers.some((existing) => existing.id === offer.id)) offers.push(offer);
            if (offers.length >= maxItems) break;
        }
    }

    return offers;
}

/**
 * Profesia.cz takes one keyword per run, so run it once per query.
 */
export async function runProfesiaCz(queries: string[], maxItems: number): Promise<JobOffer[]> {
    const offers: JobOffer[] = [];

    for (const query of queries) {
        const remaining = maxItems - offers.length;
        if (remaining <= 0) break;
        const run = await Actor.call(PROFESIA_CZ_ACTOR, { searchQuery: query, maxItems: remaining });
        const items = await readDataset(run.defaultDatasetId);
        log.info(`profesia.cz "${query}": ${items.length} items`);
        for (const item of items) {
            const offer = toOffer('profesia.cz', item, '', query);
            if (offer.url && !offers.some((existing) => existing.id === offer.id)) offers.push(offer);
            if (offers.length >= maxItems) break;
        }
    }

    return offers;
}

/**
 * StartupJobs.cz takes all keywords in one run; maxItemsPerSearch caps each keyword.
 * Details are off to keep the run cheap; the listing fields are enough for Notion.
 */
export async function runStartupJobs(queries: string[], maxItems: number): Promise<JobOffer[]> {
    const run = await Actor.call(STARTUPJOBS_CZ_ACTOR, {
        searchQueries: queries,
        maxItemsPerSearch: maxItems,
        includeDetails: false,
        includeCompanyInfo: false,
        includeEmployerRating: false,
        marketOverview: false,
        sendErrorReports: false,
    });
    const items = await readDataset(run.defaultDatasetId);
    log.info(`startupjobs.cz: ${items.length} items from ${STARTUPJOBS_CZ_ACTOR}`);
    return items.map((item: any) => toStartupOffer(item, queries.join(', ')));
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
            const run = await Actor.call(LINKEDIN_JOBS_ACTOR, { title: query, location, rows: remaining });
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
        descriptionText: source === 'jobs.cz' ? readFullDescription(item) : null,
    };
}
/** Fetch the public detail at most once plus the first HTTP redirect. No browser scripts or cookies. */
export async function enrichJobsCzForNotion(offers: JobOffer[]): Promise<JobOffer[]> {
    const { load } = await import('cheerio');
    const { Resolver } = await import('node:dns/promises');
    const { request } = await import('node:https');
    const { BlockList, isIP } = await import('node:net');
    const blockedV4 = new BlockList();
    for (const [address, bits] of [
        ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
        ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
        ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
        ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
    ] as const) blockedV4.addSubnet(address, bits, 'ipv4');
    const globalV6 = new BlockList();
    globalV6.addSubnet('2000::', 3, 'ipv6');
    const blockedV6 = new BlockList();
    for (const [address, bits] of [
        ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
    ] as const) blockedV6.addSubnet(address, bits, 'ipv6');

    const resolver = new Resolver({ timeout: 1800, tries: 1 });
    const blockedOrigins = new Set<string>();
    const dns = new Map<string, Promise<string | undefined>>();
    const results = new Array<JobOffer>(offers.length);
    const counts = { complete: 0, missing: 0, redirects: 0, secondRedirect: 0, refused: 0 };
    const redirects = new Set([301, 302, 303, 307, 308]);
    const maxBytes = 2_000_000;
    const validUrl = (u: URL): boolean => u.protocol === 'https:' && !u.port &&
        !u.username && !u.password && u.hostname.includes('.') && !u.hostname.endsWith('.') &&
        !isIP(u.hostname) && !u.hostname.startsWith('[') &&
        !/\.(?:localhost|local|internal|onion|test|invalid)$/.test(u.hostname);

    function resolvePublic(host: string) {
        let pending = dns.get(host);
        if (!pending) {
            pending = Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]).then((answers) => {
                const addresses = answers.flatMap(a => a.status === 'fulfilled' ? a.value : []);
                if (!addresses.length || addresses.some(a => isIP(a) === 4 ? blockedV4.check(a, 'ipv4') :
                    isIP(a) !== 6 || !globalV6.check(a, 'ipv6') || blockedV6.check(a, 'ipv6'))) return undefined;
                return addresses[0];
            });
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
            const req = request(url, {
                agent: false, family, signal: AbortSignal.timeout(7000),
                // Use the validated address without a second DNS lookup, while retaining TLS hostname verification.
                lookup: (_host, _options, callback) => callback(null, pinned, family),
                headers: { Accept: 'text/html', 'Accept-Encoding': 'identity', 'User-Agent': 'all-czech-it-jobs-to-notion' },
            }, (res) => {
                const status = res.statusCode ?? 0;
                if ([401, 403, 429].includes(status)) blockedOrigins.add(url.origin);
                if (status !== 200 || !res.headers['content-type']?.toLowerCase().includes('text/html') ||
                    (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')) {
                    res.destroy();
                    resolve({ status, location: res.headers.location });
                    return;
                }
                const chunks: Buffer[] = [];
                let size = 0;
                res.on('data', (chunk: Buffer) => {
                    size += chunk.length;
                    if (size > maxBytes) { res.destroy(); resolve({ status }); }
                    else chunks.push(chunk);
                });
                res.once('end', () => resolve({ status, html: Buffer.concat(chunks).toString('utf8') }));
                res.once('error', reject);
                res.once('aborted', () => reject(new Error('Incomplete response')));
            });
            req.once('error', reject);
            req.end();
        });
    }

    const titleKey = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    function sameTitle(a: string, b: string) {
        const first = titleKey(a), second = titleKey(b);
        return first.length > 0 && first === second;
    }
    function parseDescription(html: string, url: URL, title: string): string | null {
        const $ = load(html);
        function asText(body: ReturnType<typeof $>) {
            body.find('script, style, noscript, nav, [hidden], [aria-hidden="true"], form').remove();
            body.find('br').replaceWith('\n');
            body.find('li').prepend('• ');
            body.find('p, li, ul, ol, div, h2, h3, h4').append('\n');
            return readFullDescription({ description_text: body.text().replace(/[\t\r ]*\n[\t\r ]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim() });
        }
        // Support any employer publishing a JobPosting with a matching title, not a hard-coded list of domains.
        const structured = new Set<string>();
        for (const script of $('script[type="application/ld+json"]').toArray()) {
            try {
                const todo: unknown[] = [JSON.parse($(script).text())];
                for (let count = 0; todo.length && count < 2000; count++) {
                    const value = todo.pop();
                    if (Array.isArray(value)) { for (const entry of value.slice(0, 2000)) todo.push(entry); continue; }
                    if (!value || typeof value !== 'object') continue;
                    const entry = value as Record<string, unknown>;
                    const types = Array.isArray(entry['@type']) ? entry['@type'] : [entry['@type']];
                    if (types.some(t => typeof t === 'string' && /(?:^|\/)JobPosting$/.test(t)) &&
                        typeof entry.title === 'string' && sameTitle(entry.title, title) &&
                        typeof entry.description === 'string') {
                        const fragment = load(entry.description);
                        const text = asText(fragment('body'));
                        if (text) structured.add(text);
                    }
                    for (const key of ['@graph', 'mainEntity', 'itemListElement', 'item']) if (entry[key]) todo.push(entry[key]);
                }
            } catch { /* Some pages have unrelated or malformed structured data. */ }
        }
        if (structured.size === 1) return [...structured][0];
        if (structured.size > 1) return null;
        const matchingHeading = $('h1, [itemprop="title"]').toArray().some(el => sameTitle($(el).text(), title));
        if (matchingHeading) {
            const marked = $('[itemtype$="/JobPosting"] [itemprop="description"], #job-description, [data-automation-id="jobPostingDescription"], #jobDescriptionText');
            if (marked.length === 1) return asText(marked);
        }
        // These public templates carry the posting in the body, without JobPosting metadata.
        if (['www.cocuma.cz', 'cocuma.cz'].includes(url.hostname) && /^\/job\/[^/]+\/\d+\/?$/.test(url.pathname)) {
            const scope = $('#jobDetail .col-lg-8').filter((_, el) => {
                const heading = $(el).children('h1.job-title');
                return heading.length === 1 && sameTitle(heading.text(), title);
            });
            if (scope.length === 1) {
                const lead = scope.children('p.lead');
                const rows = scope.children('.company-profile-row');
                if (lead.length <= 1 && rows.length) {
                    const content = $('<div></div>').append(lead.clone(), rows.clone());
                    content.find('button, a[href^="mailto:"], a[href^="tel:"], [role="button"], .btn').remove();
                    return asText(content);
                }
            }
        }
        if (['www.jobstack.it', 'jobstack.it'].includes(url.hostname) && /^\/it-job\/[^/]+\/[a-z0-9]+\/?$/i.test(url.pathname)) {
            const scope = $('#jobpost.jobpost-2023');
            const heading = scope.find('h1.jobpost-h1-2023');
            const detailTitle = titleKey(heading.text());
            const listingTitle = titleKey(title);
            // The listing label can append salary/company metadata to the actual heading.
            if (scope.length === 1 && heading.length === 1 && detailTitle.length >= 12 &&
                (listingTitle === detailTitle || listingTitle.startsWith(detailTitle + ' '))) {
                const intro = scope.find('.jobpost-description-2023 > .wysiwyg-content');
                const requirements = scope.find('.jobpost-2023-requirements');
                const benefits = scope.find('.jobpost-2023-benefits');
                if (intro.length === 1 && requirements.length <= 1 && benefits.length <= 1) {
                    const content = $('<div></div>').append(intro.clone(), requirements.clone(), benefits.clone());
                    content.find('button, a[href^="mailto:"], a[href^="tel:"], [role="button"], .btn').remove();
                    return asText(content);
                }
            }
        }
        // Preserve the existing single-body Jobs.cz path after the numeric detail URL was checked.
        if (['www.jobs.cz', 'jobs.cz'].includes(url.hostname) && /^\/rpd\/\d+\/$/.test(url.pathname)) {
            const rich = $('.RichContent').filter((_, el) => $(el).prev().find('.JobDescriptionHeading').addBack('.JobDescriptionHeading').length > 0);
            const body = rich.length === 0 && $('.JobDescriptionHeading').length > 0 ? $('.RichContent') : rich;
            if (body.length === 1 && body.is('div')) return asText(body);
        }
        return null;
    }

    let next = 0;
    await Promise.all(Array.from({ length: Math.min(3, offers.length) }, async () => {
        while (next < offers.length) {
            const index = next++;
            const offer = offers[index];
            const copy = { ...offer, descriptionText: null as string | null };
            results[index] = copy;
            try {
                let url = new URL(offer.url);
                if (offer.source === 'jobs.cz' && ['www.jobs.cz', 'jobs.cz'].includes(url.hostname) &&
                    validUrl(url) && /^\/rpd\/\d+$/.test(url.pathname)) url.pathname += '/';
                let page = await readPage(url);
                if (redirects.has(page.status) && page.location) {
                    const destination = new URL(page.location, url);
                    counts.redirects++;
                    page = await readPage(destination);
                    if (redirects.has(page.status)) counts.secondRedirect++;
                    url = destination;
                }
                if (!page.status || [401, 403, 429].includes(page.status)) counts.refused++;
                if (page.html) copy.descriptionText = parseDescription(page.html, url, offer.title);
            } catch { /* Keep metadata if the public detail is unavailable or unrecognized. */ }
            if (copy.descriptionText) counts.complete++; else counts.missing++;
        }
    }));
    log.info('NOTION_DESCRIPTION ' + JSON.stringify(counts));
    return results;
}