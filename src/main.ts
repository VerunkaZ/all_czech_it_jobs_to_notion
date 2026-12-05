import { Actor, log } from 'apify';

import { loadSeenIds, saveSeenIds, filterNew } from './dedup.js';
import { pushToNotion, loadExistingUrls } from './notion.js';
import { matchesFilters, matchesCity, activeKeywords, KEYWORD_GROUPS } from './filters.js';
import { runJobsCz, runProfesiaCz, runStartupJobs } from './sources.js';
import { runDatatalk } from './sources/datatalk.js';
import { runJuniorGuru } from './sources/junior-guru-run.js';
import { runTitans } from './sources/titans.js';
import { runCocuma } from './sources/cocuma.js';
import { runCooljobs } from './sources/cooljobs.js';
import { runJobsik } from './sources/jobsik.js';
import { runJobstack } from './sources/jobstack.js';
import { runAsociaceAi } from './sources/asociace-ai.js';
import { runJenPrace } from './sources/jenprace.js';
import { runDobraPrace } from './sources/dobraprace.js';
import { runHitPrace } from './sources/hitprace.js';
import { runMpsv } from './sources/mpsv.js';
import { runInwork } from './sources/inwork.js';
import { fetchText } from './sources/fetch.js';
import type { JobOffer, Input } from './types.js';

await Actor.init();

const input = ((await Actor.getInput<Input>()) ?? {}) as Input;

const {
    searchQueries = ['data engineer', 'data analyst', 'python', 'machine learning', 'bi developer'],
    sources = ['jobs.cz', 'profesia.cz', 'junior.guru', 'datatalk.cz'],
    maxItemsPerSource = 5,
    customKeywords = [],
    excludeKeywords = [],
    notionDatabaseId: notionDatabaseIdInput,
    cities = [],
    cocumaCities,
    cocumaMaxPages = 1,
} = input as Input & { cocumaCities?: string[]; cocumaMaxPages?: number };

// The database ID is read from the environment variable notion_database_id, falling back to the input.
const notionDatabaseId = process.env.notion_database_id ?? notionDatabaseIdInput;

// Keywords come from the enabled groups plus the user's custom words.
const enabledGroups = Object.keys(KEYWORD_GROUPS).filter((g) => input[g as keyof Input] === true);
const keywords = activeKeywords(enabledGroups, customKeywords);

// Offers already in the Notion database are skipped before scraping.
// Without a token and database ID, only the key-value store check applies.
const notionAuthToken = process.env.NOTION_TOKEN;
const existingNotionUrls = notionAuthToken && notionDatabaseId
    ? await loadExistingUrls(notionAuthToken, notionDatabaseId)
    : new Set<string>();
if (existingNotionUrls.size > 0) {
    log.info(`Notion already holds ${existingNotionUrls.size} offer URLs; these are skipped.`);
}

// Run each source's Store Actor, collect everything into one list.
const collected: JobOffer[] = [];

if (sources.includes('jobs.cz')) {
    collected.push(...(await runJobsCz(searchQueries, maxItemsPerSource)));
}
if (sources.includes('profesia.cz')) {
    collected.push(...(await runProfesiaCz(searchQueries, maxItemsPerSource)));
}
if (sources.includes('junior.guru')) {
    collected.push(...(await runJuniorGuru(searchQueries, maxItemsPerSource, fetchText)));
}
if (sources.includes('datatalk.cz')) {
    collected.push(...(await runDatatalk(fetchText, searchQueries, maxItemsPerSource)));
}
if (sources.includes('titans.cz')) {
    collected.push(...(await runTitans(maxItemsPerSource, existingNotionUrls)));
}
if (sources.includes('startupjobs.cz')) {
    collected.push(...(await runStartupJobs(searchQueries, maxItemsPerSource)));
}
if (sources.includes('cooljobs.eu')) {
    collected.push(...(await runCooljobs(maxItemsPerSource)));
}
if (sources.includes('jobsik.cz')) {
    collected.push(...(await runJobsik(maxItemsPerSource)));
}
if (sources.includes('jobstack.it')) {
    collected.push(...(await runJobstack(searchQueries, maxItemsPerSource)));
}
if (sources.includes('inwork.cz')) {
    collected.push(...(await runInwork()));
}
if (sources.includes('mpsv.cz')) {
    collected.push(...(await runMpsv(maxItemsPerSource,
        (offer) => matchesCity(offer, cities) && matchesFilters(offer, keywords, excludeKeywords))));
}
if (sources.includes('hitprace.cz')) {
    collected.push(...(await runHitPrace(fetchText, cities, maxItemsPerSource,
        (offer) => matchesCity(offer, cities) && matchesFilters(offer, keywords, excludeKeywords))));
}
if (sources.includes('dobraprace.cz')) {
    collected.push(...(await runDobraPrace(fetchText, maxItemsPerSource,
        (offer) => matchesCity(offer, cities) && matchesFilters(offer, keywords, excludeKeywords))));
}
if (sources.includes('jenprace.cz')) {
    collected.push(...(await runJenPrace(fetchText, maxItemsPerSource,
        (offer) => matchesCity(offer, cities) && matchesFilters(offer, keywords, excludeKeywords))));
}
if (sources.includes('asociace.ai')) {
    collected.push(...(await runAsociaceAi(fetchText, maxItemsPerSource,
        (offer) => matchesCity(offer, cities) && matchesFilters(offer, keywords, excludeKeywords))));
}
if (sources.includes('cocuma.cz')) {
    // Cocuma narrows its own listing by city too; falls back to the general city list.
    const cocumaCityList = cocumaCities && cocumaCities.length > 0 ? cocumaCities : cities;
    collected.push(...(await runCocuma(searchQueries, cocumaCityList, cocumaMaxPages, maxItemsPerSource)));
}

// Dedupe against previous runs, apply keyword filters, push to Notion.
const collectedInCity = collected.filter((offer) => matchesCity(offer, cities));
const seen = await loadSeenIds();
const fresh = filterNew(collectedInCity, seen).filter((offer) => !existingNotionUrls.has(offer.url));
const cityMatched = fresh.filter((job) => matchesCity(job, cities));
const matching = cityMatched.filter((job) => matchesFilters(job, keywords, excludeKeywords));

log.info(`Collected ${collected.length} offers, ${fresh.length} new, ${matching.length} match filters`);
log.info(`City filter: ${cities.length ? cities.join(', ') : 'none'}; removed ${collected.length - collectedInCity.length} offers outside the chosen cities.`);

if (matching.length > 0) {
    await Actor.pushData(matching);
    const token = process.env.NOTION_TOKEN;
    if (token && notionDatabaseId) {
        const result = await pushToNotion(matching, token, notionDatabaseId);
        log.info(`Notion: created ${result.created} pages, ${result.failed} failed`);
    } else {
        log.warning('NOTION_TOKEN secret or notion_database_id is missing, skipping Notion sync.');
    }
}

// Remember every new offer, even ones filtered out, so they are not re-checked next run.
for (const job of fresh) seen.add(job.id);
await saveSeenIds(seen);

await Actor.exit();
