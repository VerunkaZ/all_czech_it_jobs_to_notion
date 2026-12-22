import { fairTake, safeSourceError, type Discovery } from './discovery.js';
import process from 'node:process';
import { Actor, log } from 'apify';

import { loadSeenIds, saveSeenIds, filterNew, deduplicateOffers } from './dedup.js';
import { pushToNotion, loadExistingPages, backfillDescription, preflightNotionDatabase } from './notion.js';
import { matchesFilters, matchesCity, activeKeywords, KEYWORD_GROUPS } from './filters.js';
import { runJobsCz, runProfesiaCz, runStartupJobs, runLinkedInJobs, runGlassdoorJobs } from './sources.js';
import { runDatatalk } from './sources/datatalk.js';
import { runJuniorGuru } from './sources/junior-guru-run.js';
import { runTitans } from './sources/titans.js';
import { runCocuma } from './sources/cocuma.js';
import { runCooljobs } from './sources/cooljobs.js';
import { runJobsik } from './sources/jobsik.js';
import { runJobstack } from './sources/jobstack.js';
import { runInwork } from './sources/inwork.js';
import { runPraceBrigady } from './sources/prace-brigady.js';
import { runJenFirmy } from './sources/jenfirmy.js';
import { runPraceKatalog } from './sources/prace-katalog.js';
import { runTipPrace } from './sources/tip-prace.js';
import { runJooble } from './sources/jooble.js';
import { runAsociaceAi } from './sources/asociace-ai.js';
import { runJenPrace } from './sources/jenprace.js';
import { runDobraPrace } from './sources/dobraprace.js';
import { runMpsv } from './sources/mpsv.js';
import { runAtmoskop } from './sources/atmoskop.js';
import { runContractors } from './sources/contractors.js';
import { runLever, DEFAULT_LEVER_BOARDS } from './sources/lever.js';
import { runGreenhouse, DEFAULT_GREENHOUSE_BOARDS } from './sources/greenhouse.js';
import { runItjobs } from './sources/itjobs.js';
import { runManpower } from './sources/manpowerit.js';
import { runHitPrace } from './sources/hitprace.js';
import { fetchText } from './sources/fetch.js';
import { canonicalId } from './canonical.js';
import { descriptionState, readDescription } from './description.js';
import {
    openPendingDescriptions,
    pendingMetadata,
    retryCandidates,
    type PendingDescription,
} from './pending-descriptions.js';
import { withDescriptionField } from './offer-fields.js';
import type { JobOffer } from './types.js';
import { resolveInput, readActorInput } from './input.js';
import { selectWithinRunBudget } from './run-budget.js';

if (!process.env.APIFY_TOKEN && process.env.Apify) {
    process.env.APIFY_TOKEN = process.env.Apify;
}

// Manual input shape. This is not an Indeed API or a scraper.
function parseIndeedExport(
    rows: readonly unknown[],
    maxItems: number,
    accepts: (offer: JobOffer) => boolean,
): JobOffer[] {
    const clean = (x: unknown): string => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '');
    const offers = new Map<string, JobOffer>();
    const scrapedAt = new Date().toISOString();
    for (const raw of rows.slice(0, 5000)) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const row = raw as Record<string, unknown>;
        const title = clean(row.title);
        const link = /^https:\/\/(?:cz\.|www\.)indeed\.com\/viewjob\?jk=([a-f0-9]{16})(?:[&#][^\s]*)?$/i.exec(
            clean(row.url),
        );
        const jobKey = link?.[1]?.toLowerCase();
        if (
            clean(row.countryCode).toUpperCase() !== 'CZ' ||
            !title ||
            title.length > 300 ||
            !jobKey ||
            offers.has(jobKey)
        )
            continue;
        const offer: JobOffer = {
            id: 'indeed.com:' + jobKey,
            source: 'indeed.com',
            title,
            url: 'https://cz.indeed.com/viewjob?jk=' + jobKey,
            company: clean(row.company).slice(0, 200) || null,
            location: clean(row.location).slice(0, 200) || null,
            salary: clean(row.salary).slice(0, 200) || null,
            query: '',
            scrapedAt,
            ...readDescription({
                description_text: row.description_text,
                descriptionTruncated: row.descriptionTruncated,
            }),
        };
        if (!accepts(offer)) continue;
        offers.set(jobKey, offer);
        if (offers.size >= maxItems) break;
    }
    return [...offers.values()];
}

await Actor.init();

const input = resolveInput(await readActorInput(() => Actor.getInput()));
const {
    searchQueries,
    sources,
    maxItemsPerSource: sourceLimit,
    maxItemsPerRun: runLimit,
    customKeywords,
    excludeKeywords,
    notionDatabaseId: notionDatabaseIdInput,
    cities,
} = input;

// The database ID is read from the environment variable notion_database_id, falling back to the input.
const notionDatabaseId = process.env.notion_database_id ?? notionDatabaseIdInput;

// Keywords come from the enabled groups plus the user's custom words.
const enabledGroups = Object.keys(KEYWORD_GROUPS).filter((g) => input[g as keyof typeof input] === true);
const keywords = activeKeywords(enabledGroups, customKeywords);

// Offers already in the Notion database are skipped before scraping.
// Without a token and database ID, only the key-value store check applies.
const notionAuthToken = process.env.NOTION_TOKEN;
const collected: JobOffer[] = [];
const manualIndeed = Array.isArray(input.indeedExport) && input.indeedExport.length > 0;
const indeedPreview = manualIndeed && input.indeedExportWriteToNotion !== true;
function eligibleIdentity(offer: JobOffer) {
    const existing = existingIds(offer);
    if (existing.length) return (shouldBackfill || pendingFor(offer) !== undefined) && existing.length === 1;
    return (
        !seen.has(offer.id) &&
        !seen.has(canonicalId(offer.url)) &&
        !(offer.resolvedUrl && seen.has(canonicalId(offer.resolvedUrl)))
    );
}
const acceptsLegacyOffer = (offer: JobOffer) =>
    matchesCity(offer, cities) && matchesFilters(offer, keywords, excludeKeywords) && eligibleIdentity(offer);
const jobs: ReadonlyArray<{
    sources: ReadonlyArray<JobOffer['source']>;
    run: () => Promise<JobOffer[] | Discovery>;
}> = [
    {
        sources: ['indeed.com'],
        run: async () => parseIndeedExport(input.indeedExport ?? [], sourceLimit, acceptsLegacyOffer),
    },
    { sources: ['jobs.cz'], run: () => runJobsCz(searchQueries, sourceLimit) },
    { sources: ['profesia.cz'], run: () => runProfesiaCz(searchQueries, sourceLimit) },
    { sources: ['getjob.cz'], run: () => runGetJob(searchQueries, sourceLimit, acceptsLegacyOffer) },
    { sources: ['junior.guru'], run: () => runJuniorGuru(searchQueries, fetchText) },
    { sources: ['datatalk.cz'], run: () => runDatatalk(fetchText, searchQueries) },
    {
        sources: ['titans.cz', 'join.titans.eu'],
        run: () =>
            runTitans(sourceLimit, shouldBackfill ? new Set() : existingNotionUrls, acceptsLegacyOffer),
    },
    { sources: ['startupjobs.cz'], run: () => runStartupJobs(searchQueries, sourceLimit) },
    { sources: ['linkedin.com'], run: () => runLinkedInJobs(searchQueries, sourceLimit, cities) },
    { sources: ['glassdoor.com'], run: () => runGlassdoorJobs(searchQueries, sourceLimit, cities) },
    { sources: ['cooljobs.eu'], run: () => runCooljobs(sourceLimit, acceptsLegacyOffer) },
    { sources: ['jobsik.cz'], run: () => runJobsik(sourceLimit, acceptsLegacyOffer) },
    { sources: ['jobstack.it'], run: () => runJobstack(searchQueries) },
    { sources: ['inwork.cz'], run: () => runInwork() },
    { sources: ['cocuma.cz'], run: () => runCocuma(searchQueries, 1) },
    { sources: ['prace-brigady.cz'], run: () => runPraceBrigady() },
    { sources: ['jenfirmy.cz'], run: () => runJenFirmy() },
    { sources: ['prace.katalog.cz'], run: () => runPraceKatalog() },
    { sources: ['tip-prace.cz'], run: () => runTipPrace(sourceLimit) },
    { sources: ['cz.jooble.org'], run: () => runJooble(searchQueries) },
    { sources: ['asociace.ai'], run: () => runAsociaceAi(fetchText, sourceLimit, acceptsLegacyOffer) },
    { sources: ['jenprace.cz'], run: () => runJenPrace(fetchText, sourceLimit, acceptsLegacyOffer) },
    { sources: ['dobraprace.cz'], run: () => runDobraPrace(fetchText, sourceLimit, acceptsLegacyOffer) },
    { sources: ['mpsv.cz'], run: () => runMpsv(sourceLimit, acceptsLegacyOffer) },
    { sources: ['atmoskop.cz'], run: () => runAtmoskop(sourceLimit, acceptsLegacyOffer) },
    { sources: ['contractors.cz'], run: () => runContractors(sourceLimit, acceptsLegacyOffer) },
    {
        sources: ['lever.co'],
        run: () => runLever(sourceLimit, acceptsLegacyOffer, input.leverBoards ?? DEFAULT_LEVER_BOARDS),
    },
    {
        sources: ['greenhouse.io'],
        run: () =>
            runGreenhouse(
                sourceLimit,
                acceptsLegacyOffer,
                input.greenhouseBoards ?? DEFAULT_GREENHOUSE_BOARDS,
            ),
    },
    { sources: ['itjobs.cz'], run: () => runItjobs(sourceLimit, acceptsLegacyOffer) },
    { sources: ['manpowerit.cz'], run: () => runManpower(sourceLimit, acceptsLegacyOffer) },
    { sources: ['hitprace.cz'], run: () => runHitPrace(fetchText, cities, sourceLimit, acceptsLegacyOffer) },
];
// The first ID in each runner is canonical. Old saved aliases still select the same runner.
const selected = new Set<JobOffer['source']>();
for (const id of sources) {
    const runner = jobs.find((job) => job.sources.includes(id));
    if (!runner) throw new Error('Invalid input: sources');
    selected.add(runner.sources[0]);
}
const effectiveSources: JobOffer['source'][] = manualIndeed ? ['indeed.com'] : [...selected];

const notionSourceType =
    notionAuthToken && notionDatabaseId && !indeedPreview
        ? await preflightNotionDatabase(notionAuthToken, notionDatabaseId)
        : undefined;
const seen = await loadSeenIds();
const existingNotionPages =
    notionAuthToken && notionDatabaseId
        ? await loadExistingPages(notionAuthToken, notionDatabaseId)
        : new Map<string, string[]>();
const pending =
    notionAuthToken && notionDatabaseId && !indeedPreview
        ? await openPendingDescriptions(notionDatabaseId)
        : undefined;
pending?.applyVerifiedAliases(existingNotionPages);
const existingNotionUrls = new Set(existingNotionPages.keys());
function pendingFor(offer: JobOffer): PendingDescription | undefined {
    if (!pending) return undefined;
    const keys = new Set([
        offer.id,
        canonicalId(offer.url),
        ...(offer.resolvedUrl ? [canonicalId(offer.resolvedUrl)] : []),
    ]);
    const matches = [...pending.entries.values()].filter(
        (entry) =>
            keys.has(entry.id) ||
            keys.has(canonicalId(entry.url)) ||
            (entry.resolvedUrl && keys.has(canonicalId(entry.resolvedUrl))),
    );
    // Never silently match an ambiguous pending identity.
    return matches.length === 1 ? matches[0] : undefined;
}
function rememberPending(offer: JobOffer, generated?: PendingDescription['generated'], pageId?: string) {
    if (!pending) return;
    const previous = pendingFor(offer);
    if (previous && previous.id !== offer.id) pending.entries.delete(previous.id);
    pending.entries.set(
        offer.id,
        pendingMetadata(
            offer,
            generated ?? previous?.generated,
            pageId ?? previous?.pageId,
            new Date().toISOString(),
        ),
    );
}
function markComplete(offer: JobOffer, pageId: string | undefined) {
    pending?.rememberVerifiedAlias(offer, pageId);
    const previous = pendingFor(offer);
    if (previous) pending?.entries.delete(previous.id);
    pending?.entries.delete(offer.id);
    seen.add(offer.id);
    seen.add(canonicalId(offer.url));
    if (offer.resolvedUrl) seen.add(canonicalId(offer.resolvedUrl));
}

const shouldBackfill = input.descriptionBackfill === true;
const existingIds = (offer: JobOffer) => [
    ...new Set([
        ...(existingNotionPages.get(canonicalId(offer.url)) ?? []),
        ...(offer.resolvedUrl ? (existingNotionPages.get(canonicalId(offer.resolvedUrl)) ?? []) : []),
    ]),
];
if (existingNotionUrls.size > 0) {
    log.info(`Known Notion vacancy URLs, including verified aliases: ${existingNotionUrls.size}.`);
}

type SourceQuality = {
    returned: number;
    valid: number;
    duplicates: number;
    kept: number;
    outsideCity: number;
    filteredOut: number;
    matched: number;
    written: number;
    processed: number;
    deferredByRunLimit: number;
    completeVerified: number;
    partialVerified: number;
    missing: number;
    writeUnverified: number;
    backfilled: number;
    diagnostic?: string;
    status: 'ok' | 'failed' | 'partial';
    discovery?: Discovery['discovery'] | 'unknown';
    requests?: number;
    datasetReads?: number;
};
const quality = new Map<JobOffer['source'], SourceQuality>();
const reportFor = (source: JobOffer['source']): SourceQuality => {
    source =
        jobs
            .find((job) => job.sources.includes(source))
            ?.sources.find((key) => effectiveSources.includes(key)) ?? source;
    const current = quality.get(source) ?? {
        returned: 0,
        valid: 0,
        duplicates: 0,
        kept: 0,
        outsideCity: 0,
        filteredOut: 0,
        matched: 0,
        written: 0,
        status: 'ok',
        processed: 0,
        deferredByRunLimit: 0,
        completeVerified: 0,
        partialVerified: 0,
        missing: 0,
        writeUnverified: 0,
        backfilled: 0,
    };
    quality.set(source, current);
    return current;
};
function isValidOffer(offer: JobOffer): boolean {
    if (
        !offer ||
        (offer.location != null && typeof offer.location !== 'string') ||
        typeof offer.id !== 'string' ||
        !offer.id.trim() ||
        typeof offer.title !== 'string' ||
        !offer.title.trim() ||
        typeof offer.url !== 'string' ||
        !offer.url.trim()
    )
        return false;
    try {
        const url = new URL(offer.url);
        return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
    } catch {
        return false;
    }
}
for (const job of jobs) {
    const source = job.sources.find((key) => effectiveSources.includes(key));
    if (!source) continue;
    const report = reportFor(source);
    try {
        const result = await job.run();
        const offers = Array.isArray(result) ? result : result.offers;
        report.discovery = Array.isArray(result) ? 'unknown' : result.discovery;
        if (!Array.isArray(result)) {
            report.requests = result.requests;
            report.datasetReads = result.datasetReads;
            report.diagnostic = result.diagnostic;
            if (result.discovery === 'failed') throw new Error('Discovery failed');
            if (['partial_error', 'unrecognized', 'budget_exhausted'].includes(result.discovery))
                report.status = 'partial';
        }
        if (!Array.isArray(offers)) throw new TypeError('Expected an array of offers');
        const valid = offers.filter(isValidOffer);
        report.returned += offers.length;
        report.valid += valid.length;
        const relevant = valid.filter((offer) => {
            if (!matchesCity(offer, cities)) {
                report.outsideCity++;
                return false;
            }
            if (!matchesFilters(offer, keywords, excludeKeywords)) {
                report.filteredOut++;
                return false;
            }
            if (!eligibleIdentity(offer)) {
                report.duplicates++;
                return false;
            }
            return true;
        });
        const unique = deduplicateOffers(relevant);
        report.duplicates += relevant.length - unique.length;
        const kept = fairTake(unique, sourceLimit).map(withDescriptionField);
        report.kept += kept.length;
        collected.push(...kept);
        log.info(
            'SOURCE_RESULT ' +
                source +
                ': returned=' +
                offers.length +
                ', kept=' +
                kept.length +
                ', limit=' +
                sourceLimit,
        );
    } catch (error) {
        report.status = 'failed';
        report.discovery = 'failed';
        report.diagnostic = report.diagnostic ?? safeSourceError(error);
        log.warning('SOURCE_RESULT ' + source + ': failed; ' + report.diagnostic);
    }
}

// Resolve cross-source identities before enrichment, preserving the existing backfill branch.
const matching = filterNew(collected, seen).filter((offer) => !existingIds(offer).length);
const retained = new Set(matching);
for (const offer of collected) {
    const report = reportFor(offer.source);
    if (retained.has(offer)) report.matched++;
    else report.duplicates++;
}

// Retry metadata on later runs even when a vacancy is not rediscovered. The current source selection and filters still apply.
const retries = pending
    ? retryCandidates(
          [...pending.entries.values()].filter((entry) => {
              const o: JobOffer = { ...entry, descriptionText: null };
              return (
                  isValidOffer(o) &&
                  matchesCity(o, cities) &&
                  matchesFilters(o, keywords, excludeKeywords) &&
                  eligibleIdentity(o)
              );
          }),
          effectiveSources,
          sourceLimit,
      )
    : [];
const existingCandidates = pending
    ? collected.filter((o) => existingIds(o).length === 1 && (shouldBackfill || pendingFor(o)))
    : [];
const allCandidates = deduplicateOffers([...matching, ...existingCandidates, ...retries]);
const candidates = selectWithinRunBudget(
    allCandidates,
    runLimit,
    new Set(allCandidates.filter((o) => pendingFor(o) !== undefined).map((o) => o.id)),
);
const chosen = new Set(candidates);
for (const offer of allCandidates) {
    const report = reportFor(offer.source);
    if (chosen.has(offer)) report.processed++;
    else report.deferredByRunLimit++;
}
log.info(
    'RUN_BUDGET ' +
        JSON.stringify({
            limit: runLimit,
            eligible: allCandidates.length,
            processed: candidates.length,
            deferred: allCandidates.length - candidates.length,
        }),
);
const enriched =
    candidates.length && notionAuthToken && notionDatabaseId && !indeedPreview
        ? await (await import('./sources.js')).enrichOffersForNotion(candidates)
        : candidates;
const ready = filterNew(enriched, seen).filter(
    (offer) => !existingIds(offer).length && !pendingFor(offer)?.pageId,
);
const coverage = new Map<string, { complete: number; partial: number; missing: number }>();
for (const offer of deduplicateOffers(enriched)) {
    const counts = coverage.get(offer.source) ?? { complete: 0, partial: 0, missing: 0 };
    counts[descriptionState(offer)]++;
    if (descriptionState(offer) === 'missing') reportFor(offer.source).missing++;
    coverage.set(offer.source, counts);
}
for (const [source, counts] of coverage)
    log.info('DESCRIPTION_COVERAGE ' + source + ': ' + JSON.stringify(counts));
if (ready.length)
    await Actor.pushData(
        ready.map(({ descriptionText: _descriptionText, ...metadata }) => ({
            ...metadata,
            descriptionState: descriptionState({ ...metadata, descriptionText: _descriptionText }),
        })),
    );
if (pending && notionAuthToken && notionDatabaseId && notionSourceType) {
    // Save retry metadata before sending any Notion write; never store the description body in Apify.
    for (const offer of ready) rememberPending(offer);
    await pending.persist();
    const outcomes: Record<string, number> = {};
    for (const offer of deduplicateOffers(enriched)) {
        const ids = existingIds(offer);
        if (ids.length !== 1) continue;
        const entry = pendingFor(offer);
        if (!entry && !shouldBackfill) continue;
        if (entry?.pageId && entry.pageId !== ids[0]) {
            outcomes.conflict = (outcomes.conflict ?? 0) + 1;
            continue;
        }
        const status = await backfillDescription(
            offer,
            ids[0],
            notionAuthToken,
            entry?.generated,
            (generated) => rememberPending(offer, generated, ids[0]),
        );
        outcomes[status] = (outcomes[status] ?? 0) + 1;
        if (status === 'written') {
            markComplete(offer, ids[0]);
            reportFor(offer.source).backfilled++;
            reportFor(offer.source).completeVerified++;
        } else {
            if (status === 'failed') reportFor(offer.source).writeUnverified++;
            if (entry || status === 'partial' || status === 'failed' || status === 'missing')
                rememberPending(offer, undefined, ids[0]);
        }
        await pending.persist();
    }
    log.info('NOTION_BACKFILL ' + JSON.stringify(outcomes));
    const writable = ready.filter((offer) => descriptionState(offer) !== 'missing');
    const result = writable.length
        ? await pushToNotion(writable, notionAuthToken, notionDatabaseId, notionSourceType)
        : { created: 0, failed: 0, written: [], verified: [], outcomes: [] };
    for (const outcome of result.outcomes) {
        const report = reportFor(outcome.offer.source);
        if (outcome.verified && descriptionState(outcome.offer) === 'complete') {
            markComplete(outcome.offer, outcome.pageId);
            report.completeVerified++;
        } else {
            rememberPending(outcome.offer, outcome.generated, outcome.pageId);
            if (outcome.verified) report.partialVerified++;
            else report.writeUnverified++;
        }
    }
    for (const offer of result.written) reportFor(offer.source).written++;
    await pending.persist();
    log.info(
        'NOTION_SYNC ' +
            (result.failed ||
            result.outcomes.some((o) => !o.verified || descriptionState(o.offer) !== 'complete') ||
            ready.length > writable.length
                ? 'partial'
                : 'written') +
            ': ' +
            result.created +
            '/' +
            writable.length +
            ' created, ' +
            result.verified.length +
            ' complete verified, ' +
            (ready.length - writable.length) +
            ' deferred, ' +
            result.failed +
            ' failed.',
    );
} else if (indeedPreview) log.info('NOTION_SYNC preview_only: no pages written.');
else if (!ready.length) log.info('NOTION_SYNC skipped_no_matches: no new offers passed the filters.');
else log.warning('NOTION_SYNC skipped_missing_config: NOTION_TOKEN or notion_database_id is missing.');
for (const [source, report] of quality) {
    log.info('SOURCE_QUALITY ' + source + ': ' + JSON.stringify(report));
}
if (!indeedPreview) await saveSeenIds(seen);

await Actor.exit();

function normalizeGetJob(value: string): string {
    return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

async function runGetJob(
    queries: string[],
    maxItems: number,
    accepts: (offer: JobOffer) => boolean,
): Promise<JobOffer[]> {
    const terms = [...new Set(queries.map(normalizeGetJob).filter(Boolean))].map((query) =>
        query.split(/\s+/),
    );
    const offers = new Map<string, JobOffer>();
    const scrapedAt = new Date().toISOString();
    for (let page = 1; page <= 5 && offers.size < maxItems; page++) {
        const url = new URL('https://getjob.cz/api/jobs/board');
        url.searchParams.set('obor', 'IT a technologie');
        url.searchParams.set('strana', String(page));
        const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' });
        if (!response.ok) throw new Error('GetJob HTTP ' + response.status);
        const data = (await response.json()) as { nabidky?: unknown; ma_dalsi?: unknown };
        if (!Array.isArray(data?.nabidky) || typeof data.ma_dalsi !== 'boolean') {
            throw new Error('Unexpected GetJob listings format');
        }
        for (const raw of data.nabidky) {
            if (!raw || typeof raw !== 'object' || raw.zdroj?.kind !== 'vlastni') continue;
            const clean = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
            const slug = clean(raw.slug);
            const title = clean(raw.title);
            if (!/^[a-z0-9-]+$/.test(slug) || !title) continue;
            const id = 'getjob.cz:' + (clean(raw.id) || slug);
            if (offers.has(id)) continue;
            const searchable = normalizeGetJob(
                [title, ...(Array.isArray(raw.tags) ? raw.tags.map(clean) : [])].join(' '),
            );
            if (terms.length && !terms.some((words) => words.every((word) => searchable.includes(word))))
                continue;
            const offer: JobOffer = {
                id,
                source: 'getjob.cz',
                title,
                url: 'https://getjob.cz/prace/' + slug,
                company: clean(raw.company) || null,
                location: clean(raw.location) || null,
                salary: raw.mzda?.je_odhad === false ? clean(raw.mzda.text) || null : null,
                query: '',
                scrapedAt,
            };
            if (accepts(offer)) offers.set(id, offer);
            if (offers.size >= maxItems) break;
        }
        if (!data.ma_dalsi) break;
    }
    return [...offers.values()];
}
