import { Actor, log } from 'apify';
import type { JobOffer } from './types.js';
import { canonicalId } from './canonical.js';

// Store Actors used for each source. Their input and output schemas were
// checked with fetch-actor-details before writing this file.
const JOBS_CZ_ACTOR = 'shahidirfan/Jobs-cz-Scraper';
const PROFESIA_CZ_ACTOR = 'unfenced-group/profesia-cz-scraper';
const STARTUPJOBS_CZ_ACTOR = 'tsutseisoftware/startupjobs-scraper';

/**
 * Jobs.cz takes one keyword per run, so run it once per query.
 * Results are mapped into our common JobOffer shape.
 */
export async function runJobsCz(queries: string[], maxItems: number): Promise<JobOffer[]> {
    const offers: JobOffer[] = [];

    for (const query of queries) {
        const remaining = maxItems - offers.length;
        if (remaining <= 0) break;
        const run = await Actor.call(JOBS_CZ_ACTOR, { keyword: query, results_wanted: remaining, collectDetails: true });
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
    };
}
