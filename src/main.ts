import {
  sourceWork,
  countRequest,
  CollectionStopped,
  failureReason,
  recordSourceError,
  type CollectionLimit,
  type SourceWork,
} from "./source-work.js";
import process from "node:process";
import { Actor, log } from "apify";

import { loadSeenIds, saveSeenIds, deduplicateOffers } from "./dedup.js";
import {
  pushToNotion,
  loadExistingPages,
  backfillDescription,
  checkNotionSchema,
} from "./notion.js";
import {
  matchesFilters,
  matchesCity,
  activeKeywords,
  KEYWORD_GROUPS,
} from "./filters.js";
import {
  runJobsCz,
  runProfesiaCz,
  runStartupJobs,
  runLinkedInJobs,
  runGlassdoorJobs,
} from "./sources.js";
import { runDatatalk } from "./sources/datatalk.js";
import { runJuniorGuru } from "./sources/junior-guru-run.js";
import { runTitans } from "./sources/titans.js";
import { runCocuma } from "./sources/cocuma.js";
import { runCooljobs } from "./sources/cooljobs.js";
import { runJobsik } from "./sources/jobsik.js";
import { runJobstack } from "./sources/jobstack.js";
import { runInwork } from "./sources/inwork.js";
import { runPraceBrigady } from "./sources/prace-brigady.js";
import { runJenFirmy } from "./sources/jenfirmy.js";
import { runPraceKatalog } from "./sources/prace-katalog.js";
import { runTipPrace } from "./sources/tip-prace.js";
import { runJooble } from "./sources/jooble.js";
import { runAsociaceAi } from "./sources/asociace-ai.js";
import { runJenPrace } from "./sources/jenprace.js";
import { runDobraPrace } from "./sources/dobraprace.js";
import { runMpsv } from "./sources/mpsv.js";
import { runAtmoskop } from "./sources/atmoskop.js";
import { runContractors } from "./sources/contractors.js";
import { runLever, DEFAULT_LEVER_BOARDS } from "./sources/lever.js";
import {
  runGreenhouse,
  DEFAULT_GREENHOUSE_BOARDS,
} from "./sources/greenhouse.js";
import { runItjobs } from "./sources/itjobs.js";
import { runManpower } from "./sources/manpowerit.js";
import { runHitPrace } from "./sources/hitprace.js";
import { fetchText } from "./sources/fetch.js";
import { resolveProxySettings, SharedProxy } from "./proxy.js";
import { canonicalId } from "./canonical.js";
import {
  buildDescriptionToggle,
  descriptionFields,
  missingReasons,
} from "./description.js";
import { withDescriptionField } from "./offer-fields.js";
import type { JobOffer, Input } from "./types.js";

if (!process.env.APIFY_TOKEN && process.env.Apify) {
  process.env.APIFY_TOKEN = process.env.Apify;
}

// Manual input shape. This is not an Indeed API or a scraper.
function parseIndeedExport(
  rows: readonly unknown[],
  maxItems: number,
  accepts: (offer: JobOffer) => boolean,
): JobOffer[] {
  const clean = (x: unknown): string =>
    typeof x === "string" ? x.replace(/\s+/g, " ").trim() : "";
  const offers = new Map<string, JobOffer>();
  const scrapedAt = new Date().toISOString();
  for (const raw of rows.slice(0, 5000)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const title = clean(row.title);
    const link =
      /^https:\/\/(?:cz\.|www\.)indeed\.com\/viewjob\?jk=([a-f0-9]{16})(?:[&#][^\s]*)?$/i.exec(
        clean(row.url),
      );
    const jobKey = link?.[1]?.toLowerCase();
    if (
      clean(row.countryCode).toUpperCase() !== "CZ" ||
      !title ||
      title.length > 300 ||
      !jobKey ||
      offers.has(jobKey)
    )
      continue;
    const offer: JobOffer = {
      id: "indeed.com:" + jobKey,
      source: "indeed.com",
      title,
      url: "https://cz.indeed.com/viewjob?jk=" + jobKey,
      company: clean(row.company).slice(0, 200) || null,
      location: clean(row.location).slice(0, 200) || null,
      salary: clean(row.salary).slice(0, 200) || null,
      query: "",
      scrapedAt,
      ...descriptionFields({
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

const input = ((await Actor.getInput<Input>()) ?? {}) as Input;

for (const name of ["maxCollectionSeconds", "maxCollectionRequests"] as const) {
  const value = input[name];
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
    throw new Error(name + " must be a positive safe integer");
  }
}

// The local SDK fills schema defaults only when the schema is available.
const groupNames = Object.keys(KEYWORD_GROUPS);
const useRoleDefaults =
  input.customKeywords === undefined &&
  groupNames.every((g) => input[g as keyof Input] === undefined);

const {
  searchQueries = [
    "data engineer",
    "data analyst",
    "python",
    "machine learning",
    "bi developer",
  ],
  sources = [
    "jobs.cz",
    "profesia.cz",
    "getjob.cz",
    "junior.guru",
    "datatalk.cz",
    "titans.cz",
    "join.titans.eu",
    "startupjobs.cz",
    "linkedin.com",
    "glassdoor.com",
    "jobsik.cz",
    "cocuma.cz",
    "cooljobs.eu",
    "jobstack.it",
    "prace-brigady.cz",
    "jenfirmy.cz",
    "prace.katalog.cz",
    "cz.jooble.org",
    "asociace.ai",
    "jenprace.cz",
    "dobraprace.cz",
    "mpsv.cz",
    "hitprace.cz",
    "lever.co",
    "greenhouse.io",
    "itjobs.cz",
    "manpowerit.cz",
    "atmoskop.cz",
    "contractors.cz",
    "inwork.cz",
    "tip-prace.cz",
  ],
  maxItemsPerSource = 5,
  customKeywords = useRoleDefaults
    ? ["AI engineer", "AI data", "AI developer", "Agentic"]
    : [],
  excludeKeywords = useRoleDefaults ? ["senior"] : [],
  notionDatabaseId: notionDatabaseIdInput,
  cities = ["Praha"],
} = input as Input;

// The database ID is read from the environment variable notion_database_id, falling back to the input.
const notionDatabaseId =
  process.env.notion_database_id ?? notionDatabaseIdInput;

// Keywords come from the enabled groups plus the user's custom words.
const enabledGroups = useRoleDefaults
  ? ["groupDataBi"]
  : groupNames.filter((g) => input[g as keyof Input] === true);
const keywords = activeKeywords(enabledGroups, customKeywords);

const queryLimit = input.maxItemsPerQuery;
if (
  queryLimit !== undefined &&
  (!Number.isSafeInteger(queryLimit) || queryLimit < 1 || queryLimit > 500)
) {
  throw new Error("maxItemsPerQuery must be an integer from 1 to 500");
}
if (
  !Number.isSafeInteger(maxItemsPerSource) ||
  maxItemsPerSource < 1 ||
  maxItemsPerSource > 500
) {
  throw new Error("maxItemsPerSource must be an integer from 1 to 500");
}
const sourceLimit = maxItemsPerSource;
const manualIndeed =
  Array.isArray(input.indeedExport) && input.indeedExport.length > 0;
if (
  !manualIndeed &&
  (!Array.isArray(sources) ||
    sources.some((source) => typeof source !== "string"))
) {
  throw new Error("sources must be an array of source IDs");
}
const proxySettings = resolveProxySettings(
  input.proxyConfiguration,
  input.proxySources,
);
const sharedProxy = new SharedProxy(proxySettings);
const effectiveSources: JobOffer["source"][] = manualIndeed
  ? ["indeed.com"]
  : [...new Set<JobOffer["source"]>(sources)];
const indeedPreview = manualIndeed && input.indeedExportWriteToNotion !== true;
const uniqueQueries = [...new Set(searchQueries)];

async function byQuery(
  terms: string[],
  search: (queries: string[], limit: number) => Promise<JobOffer[]>,
) {
  if (queryLimit === undefined) return search(terms, sourceLimit);
  const offers: JobOffer[] = [];
  for (const term of uniqueQueries) {
    if (sourceWork.getStore()?.report.limitedBy) break;
    try {
      const rows = await search([term], queryLimit);
      offers.push(...rows.slice(0, queryLimit));
    } catch (error) {
      if (!offers.length) throw error;
      if (!(error instanceof CollectionStopped)) recordSourceError(error);
      break;
    }
  }
  return offers;
}
const jobs: ReadonlyArray<{
  sources: ReadonlyArray<JobOffer["source"]>;
  run: () => Promise<JobOffer[]>;
}> = [
  {
    sources: ["indeed.com"],
    run: async () =>
      parseIndeedExport(
        input.indeedExport ?? [],
        sourceLimit,
        acceptsLegacyOffer,
      ),
  },
  {
    sources: ["jobs.cz"],
    run: () =>
      runJobsCz(
        uniqueQueries,
        sourceLimit,
        countsTowardLimit,
        cities,
        queryLimit,
      ),
  },
  {
    sources: ["profesia.cz"],
    run: () =>
      byQuery(uniqueQueries, (terms, limit) =>
        runProfesiaCz(terms, limit, countsTowardLimit),
      ),
  },
  {
    sources: ["getjob.cz"],
    run: () => runGetJob(searchQueries, sourceLimit, acceptsLegacyOffer),
  },
  {
    sources: ["junior.guru"],
    run: () => runJuniorGuru(searchQueries, fetchText),
  },
  {
    sources: ["datatalk.cz"],
    run: () => runDatatalk(fetchText, searchQueries),
  },
  {
    sources: ["titans.cz", "join.titans.eu"],
    run: () =>
      runTitans(
        sourceLimit * 10,
        shouldBackfill ? new Set() : existingNotionUrls,
        (title) => matchesFilters({ title }, keywords, excludeKeywords),
      ),
  },
  {
    sources: ["startupjobs.cz"],
    run: () =>
      runStartupJobs(
        searchQueries,
        sourceLimit,
        queryLimit,
        sharedProxy.uses("startupjobs.cz")
          ? proxySettings.childProxyConfiguration
          : undefined,
      ),
  },
  {
    sources: ["linkedin.com"],
    run: () =>
      byQuery(searchQueries, (terms, limit) =>
        runLinkedInJobs(terms, limit, cities, countsTowardLimit),
      ),
  },
  {
    sources: ["glassdoor.com"],
    run: () =>
      byQuery(uniqueQueries, (terms, limit) =>
        runGlassdoorJobs(terms, limit, [...new Set(cities)], countsTowardLimit),
      ),
  },
  {
    sources: ["cooljobs.eu"],
    run: () => runCooljobs(sourceLimit, acceptsCandidate),
  },
  { sources: ["jobsik.cz"], run: () => runJobsik(sourceLimit * 10) },
  {
    sources: ["jobstack.it"],
    run: () => runJobstack(searchQueries, queryLimit),
  },
  { sources: ["inwork.cz"], run: () => runInwork() },
  {
    sources: ["cocuma.cz"],
    run: () =>
      runCocuma(uniqueQueries, 1, sourceLimit * 10, cities, queryLimit),
  },
  { sources: ["prace-brigady.cz"], run: () => runPraceBrigady() },
  { sources: ["jenfirmy.cz"], run: () => runJenFirmy() },
  { sources: ["prace.katalog.cz"], run: () => runPraceKatalog() },
  { sources: ["tip-prace.cz"], run: () => runTipPrace(sourceLimit * 10) },
  {
    sources: ["cz.jooble.org"],
    run: () =>
      byQuery(searchQueries, (terms) => runJooble(terms, cities, queryLimit)),
  },
  {
    sources: ["asociace.ai"],
    run: () => runAsociaceAi(fetchText, sourceLimit, acceptsLegacyOffer),
  },
  {
    sources: ["jenprace.cz"],
    run: () => runJenPrace(fetchText, sourceLimit, acceptsLegacyOffer),
  },
  {
    sources: ["dobraprace.cz"],
    run: () => runDobraPrace(fetchText, sourceLimit, acceptsLegacyOffer),
  },
  { sources: ["mpsv.cz"], run: () => runMpsv(sourceLimit, acceptsLegacyOffer) },
  {
    sources: ["atmoskop.cz"],
    run: () =>
      runAtmoskop(sourceLimit, acceptsLegacyOffer, undefined, acceptsCandidate),
  },
  {
    sources: ["contractors.cz"],
    run: () => runContractors(sourceLimit, acceptsLegacyOffer),
  },
  {
    sources: ["lever.co"],
    run: () =>
      runLever(
        sourceLimit,
        acceptsLegacyOffer,
        input.leverBoards ?? DEFAULT_LEVER_BOARDS,
      ),
  },
  {
    sources: ["greenhouse.io"],
    run: () =>
      runGreenhouse(
        sourceLimit,
        acceptsLegacyOffer,
        input.greenhouseBoards ?? DEFAULT_GREENHOUSE_BOARDS,
      ),
  },
  {
    sources: ["itjobs.cz"],
    run: () =>
      runItjobs(sourceLimit, acceptsLegacyOffer, undefined, acceptsCandidate),
  },
  {
    sources: ["manpowerit.cz"],
    run: () =>
      runManpower(sourceLimit, acceptsLegacyOffer, undefined, acceptsCandidate),
  },
  {
    sources: ["hitprace.cz"],
    run: () => runHitPrace(fetchText, cities, sourceLimit, acceptsLegacyOffer),
  },
];
const unknownSources = effectiveSources.filter(
  (source) => !jobs.some((job) => job.sources.includes(source)),
);
if (unknownSources.length) throw new Error("Unknown source ID in sources");

// Offers already in the Notion database are skipped before scraping.
// Without a token and database ID, only the key-value store check applies.
const notionAuthToken = process.env.NOTION_TOKEN;
const timing = { notionLookupMs: 0, notionWriteMs: 0, enrichmentMs: 0 };
const lookupStart = performance.now();
if (notionAuthToken && notionDatabaseId && !indeedPreview) {
  const writingSources = effectiveSources.map((id) =>
    id === "join.titans.eu" ? "titans.cz" : id,
  );
  await checkNotionSchema(notionAuthToken, notionDatabaseId, [
    ...new Set(writingSources),
  ]);
}
const existingNotionPages =
  notionAuthToken && notionDatabaseId
    ? await loadExistingPages(notionAuthToken, notionDatabaseId)
    : new Map<string, string[]>();
if (notionAuthToken && notionDatabaseId)
  timing.notionLookupMs = Math.round(performance.now() - lookupStart);
const existingNotionUrls = new Set(existingNotionPages.keys());
const shouldBackfill = input.descriptionBackfill === true;
const existingIds = (offer: JobOffer) => [
  ...new Set([
    ...(existingNotionPages.get(canonicalId(offer.url)) ?? []),
    ...(offer.resolvedUrl
      ? (existingNotionPages.get(canonicalId(offer.resolvedUrl)) ?? [])
      : []),
  ]),
];
if (existingNotionUrls.size > 0) {
  log.info(
    `Notion already holds ${existingNotionUrls.size} offer URLs; these are skipped.`,
  );
}

const seen = await loadSeenIds();
const acceptsLegacyOffer = (offer: JobOffer) =>
  matchesCity(offer, cities) &&
  matchesFilters(offer, keywords, excludeKeywords) &&
  (shouldBackfill || !existingIds(offer).length);
// The native listings already supply an exact title and posting identity. Location still needs the detail.
const acceptsCandidate = (
  candidate: Pick<JobOffer, "id" | "url" | "title">,
) => {
  if (!matchesFilters(candidate, keywords, excludeKeywords)) return false;
  if (shouldBackfill) return true;
  const url = canonicalId(candidate.url);
  return (
    !seen.has(candidate.id) && !seen.has(url) && !existingNotionUrls.has(url)
  );
};
// Child searches count only offers that can occupy a slot in this source.
function countsTowardLimit(offer: JobOffer) {
  if (!isValidOffer(offer) || !acceptsLegacyOffer(offer)) return false;
  const pages = existingIds(offer);
  if (pages.length) return shouldBackfill && pages.length === 1;
  return !seen.has(offer.id) && !seen.has(canonicalId(offer.url));
}

type SourceQuality = SourceWork & {
  collectionMs: number;
  notionMs: number;
  writtenWithText: number;
  writtenWithoutText: number;
  returned: number;
  valid: number;
  duplicates: number;
  kept: number;
  backfillCandidates: number;
  outsideCity: number;
  filteredOut: number;
  matched: number;
  written: number;
  status: "ok" | "partial" | "failed" | "skipped";
};
const quality = new Map<JobOffer["source"], SourceQuality>();
const reportFor = (source: JobOffer["source"]): SourceQuality => {
  source =
    jobs
      .find((job) => job.sources.includes(source))
      ?.sources.find((key) => effectiveSources.includes(key)) ?? source;
  const current = quality.get(source) ?? {
    listingRequests: 0,
    detailRequests: 0,
    collectionMs: 0,
    notionMs: 0,
    writtenWithText: 0,
    writtenWithoutText: 0,
    returned: 0,
    valid: 0,
    duplicates: 0,
    kept: 0,
    backfillCandidates: 0,
    outsideCity: 0,
    filteredOut: 0,
    matched: 0,
    written: 0,
    status: "ok",
  };
  quality.set(source, current);
  return current;
};
function isValidOffer(offer: JobOffer): boolean {
  if (
    !offer ||
    typeof offer.id !== "string" ||
    !offer.id.trim() ||
    typeof offer.title !== "string" ||
    !offer.title.trim() ||
    typeof offer.url !== "string" ||
    !offer.url.trim()
  )
    return false;
  try {
    const url = new URL(offer.url);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
// Check and reserve synchronously so the two workers cannot spend the same slot.
const collectionStart = performance.now();
let requests = 0;
let stoppedBy: CollectionLimit | undefined;
function collectionLimit(): CollectionLimit | undefined {
  if (stoppedBy) return stoppedBy;
  if (
    input.maxCollectionRequests !== undefined &&
    requests >= input.maxCollectionRequests
  ) {
    stoppedBy = "request_limit";
  } else if (
    input.maxCollectionSeconds !== undefined &&
    performance.now() - collectionStart >= input.maxCollectionSeconds * 1000
  ) {
    stoppedBy = "time_limit";
  }
  return stoppedBy;
}
function reserve() {
  const limit = collectionLimit();
  if (!limit) requests++;
  return limit;
}

async function collectSource(
  job: (typeof jobs)[number],
  source: JobOffer["source"],
): Promise<JobOffer[]> {
  const report = reportFor(source);
  const limit = collectionLimit();
  if (limit) {
    report.limitedBy = limit;
    report.status = "skipped";
    return [];
  }
  const started = performance.now();
  try {
    const offers = await sourceWork.run({ report, reserve }, () =>
      sharedProxy.uses(source) ? sharedProxy.run(source, job.run) : job.run(),
    );
    if (!Array.isArray(offers))
      throw new TypeError("Expected an array of offers");
    const valid = offers.filter(isValidOffer);
    const relevant = valid.filter((offer) => {
      if (!matchesCity(offer, cities)) {
        report.outsideCity++;
        return false;
      }
      if (!matchesFilters(offer, keywords, excludeKeywords)) {
        report.filteredOut++;
        return false;
      }
      return true;
    });
    if (
      report.child &&
      report.child.failed === report.child.calls &&
      offers.length === 0
    )
      report.status = "failed";
    else if (report.reason || report.limitedBy) report.status = "partial";
    report.returned += offers.length;
    report.valid += valid.length;
    log.info(
      "SOURCE_RESULT " +
        source +
        ": returned=" +
        offers.length +
        ", relevant=" +
        relevant.length +
        ", limit=" +
        sourceLimit,
    );
    return relevant;
  } catch (error) {
    if (error instanceof CollectionStopped) {
      report.status = "partial";
      return [];
    }
    report.status = "failed";
    report.reason ??= failureReason(error);
    log.warning(
      "SOURCE_RESULT " +
        source +
        ": failed " +
        report.reason +
        (error instanceof Error ? " (" + error.message + ")" : ""),
    );
    return [];
  } finally {
    report.collectionMs = Math.round(performance.now() - started);
  }
}

// Offers are written to Notion as soon as their source finishes collecting,
// through one serialized queue, so an interrupted run or a failed source
// cannot lose the sources that already completed. Collection continues in
// parallel with the queue; the queue alone decides cross-source duplicates:
// the first source to claim an offer identity writes it, and a later source
// returning the same offer is counted as a duplicate instead of writing a
// second page.
const claimed = new Map<string, string>();
const claimKeys = (offer: JobOffer) => [
  canonicalId(offer.id),
  canonicalId(offer.url),
  ...(offer.resolvedUrl ? [canonicalId(offer.resolvedUrl)] : []),
];
const claimedByOther = (offer: JobOffer) =>
  claimKeys(offer).some((key) => {
    const owner = claimed.get(key);
    return owner !== undefined && owner !== offer.id;
  });
const claim = (offer: JobOffer) => {
  for (const key of claimKeys(offer))
    if (!claimed.has(key)) claimed.set(key, offer.id);
};
const totals = { matching: 0, ready: 0, written: 0, failed: 0 };
let loggedPreview = false;
let loggedMissingConfig = false;
let seenDirty = false;
let seenPersisted = false;

async function enrich(offers: JobOffer[]) {
  const started = performance.now();
  const { enrichOffersForNotion } = await import("./sources.js");
  const result = await enrichOffersForNotion(
    offers,
    (source) => reportFor(source).detailRequests++,
    (source) => sharedProxy.dispatcherFor(source),
  );
  timing.enrichmentMs += Math.round(performance.now() - started);
  return result.filter((offer) => {
    if (matchesCity(offer, cities)) return true;
    reportFor(offer.source).outsideCity++;
    return false;
  });
}

function recordWrite(source: JobOffer["source"], elapsedMs: number) {
  reportFor(source).notionMs += elapsedMs;
  timing.notionWriteMs += elapsedMs;
}

async function backfill(offer: JobOffer, token: string) {
  const started = performance.now();
  const result = await backfillDescription(offer, existingIds(offer)[0], token);
  recordWrite(offer.source, Math.round(performance.now() - started));
  return result;
}

// Select, enrich and write one source's offers. Runs only inside the write
// queue, so claim checks, the seen set and Notion writes never race between
// the two collection workers. A failure here marks this source partial and
// leaves the other sources' writes untouched.
async function processSource(
  source: JobOffer["source"],
  collected: JobOffer[],
) {
  const report = reportFor(source);
  const markSeen = (offer: JobOffer) => {
    seen.add(offer.id);
    seen.add(canonicalId(offer.url));
    if (offer.resolvedUrl) seen.add(canonicalId(offer.resolvedUrl));
    seenDirty = true;
  };
  try {
    // Dedupe inside the source before any selection, then apply the
    // existing-page, seen and per-source relevant-limit rules.
    const distinct = deduplicateOffers(collected);
    report.duplicates += collected.length - distinct.length;
    const matching: JobOffer[] = [];
    const candidates: JobOffer[] = [];
    for (const offer of distinct) {
      if (claimedByOther(offer)) {
        report.duplicates++;
        continue;
      }
      const pages = existingIds(offer);
      const repair = shouldBackfill && pages.length === 1;
      const alreadySeen =
        seen.has(offer.id) ||
        seen.has(canonicalId(offer.url)) ||
        (offer.resolvedUrl !== undefined &&
          seen.has(canonicalId(offer.resolvedUrl)));
      if (!repair && (pages.length || alreadySeen)) {
        report.duplicates++;
        continue;
      }
      if (repair) {
        if (report.backfillCandidates >= sourceLimit) continue;
        candidates.push(withDescriptionField(offer));
        report.backfillCandidates++;
      } else {
        if (report.matched >= sourceLimit) continue;
        matching.push(withDescriptionField(offer));
        report.matched++;
      }
      claim(offer);
      report.kept++;
    }
    totals.matching += matching.length;
    if (collected.length)
      log.info(
        "Collected " +
          collected.length +
          " relevant offers from " +
          source +
          ", " +
          matching.length +
          " new within source limits",
      );

    // Exact known posting URLs only. Opt-in, never create a new page in the backfill branch.
    if (
      shouldBackfill &&
      notionAuthToken &&
      notionDatabaseId &&
      !indeedPreview &&
      candidates.length
    ) {
      const enriched = await enrich(candidates);
      const outcomes: Record<string, number> = {};
      for (const offer of enriched) {
        if (claimedByOther(offer)) {
          report.duplicates++;
          continue;
        }
        claim(offer);
        const status = await backfill(offer, notionAuthToken);
        outcomes[status] = (outcomes[status] ?? 0) + 1;
        if (status === "written") markSeen(offer);
      }
      log.info("NOTION_BACKFILL " + JSON.stringify(outcomes));
    }

    if (!matching.length) return;
    const enriched =
      notionAuthToken && notionDatabaseId && !indeedPreview
        ? await enrich(matching)
        : matching;
    if (
      shouldBackfill &&
      notionAuthToken &&
      notionDatabaseId &&
      !indeedPreview
    ) {
      for (const offer of deduplicateOffers(enriched).filter(
        (o) => existingIds(o).length === 1,
      )) {
        if (claimedByOther(offer)) continue;
        if (report.backfillCandidates >= sourceLimit) continue;
        report.backfillCandidates++;
        claim(offer);
        const result = await backfill(offer, notionAuthToken);
        log.info("NOTION_ALIAS_BACKFILL " + result);
      }
    }
    const ready = enriched.filter(
      (offer) =>
        !claimedByOther(offer) &&
        !seen.has(offer.id) &&
        !seen.has(canonicalId(offer.url)) &&
        !(
          offer.resolvedUrl !== undefined &&
          seen.has(canonicalId(offer.resolvedUrl))
        ) &&
        !existingIds(offer).length,
    );
    for (const offer of ready) claim(offer);
    totals.ready += ready.length;
    const coverage = new Map<string, JobOffer[]>();
    for (const offer of ready) {
      const group = coverage.get(offer.source) ?? [];
      group.push(offer);
      coverage.set(offer.source, group);
    }
    for (const [coverageSource, group] of coverage) {
      const reasons = missingReasons(group);
      const missing = Object.values(reasons).reduce(
        (sum, count) => sum + count,
        0,
      );
      log.info(
        "DESCRIPTION_COVERAGE " +
          coverageSource +
          ": " +
          JSON.stringify({
            complete: group.length - missing,
            missing,
            missingReasons: reasons,
          }),
      );
    }
    if (ready.length) {
      try {
        await Actor.pushData(
          ready.map(
            ({
              descriptionText: _descriptionText,
              descriptionIssue: _issue,
              ...metadata
            }) => metadata,
          ),
        );
      } catch (error) {
        log.warning(
          "Dataset push failed for " + source + ": " + failureReason(error),
        );
      }
    }
    if (indeedPreview) {
      if (!loggedPreview) {
        log.info("NOTION_SYNC preview_only: no pages written.");
        loggedPreview = true;
      }
    } else if (notionAuthToken && notionDatabaseId) {
      if (ready.length) {
        const result = await pushToNotion(
          ready,
          notionAuthToken,
          notionDatabaseId,
          recordWrite,
        );
        totals.written += result.written.length;
        totals.failed += result.failed;
        // Mark as seen only the offers written to Notion with complete text;
        // a card with missing text is pending, not fully processed.
        for (const job of result.written) {
          const jobReport = reportFor(job.source);
          if (buildDescriptionToggle(job)) {
            markSeen(job);
            jobReport.writtenWithText++;
          } else {
            jobReport.writtenWithoutText++;
          }
          jobReport.written++;
        }
        const status =
          result.failed === 0
            ? "written"
            : result.created === 0
              ? "failed"
              : "partial";
        const summary =
          "NOTION_SYNC " +
          source +
          " " +
          status +
          ": " +
          result.created +
          "/" +
          ready.length +
          " written, " +
          result.failed +
          " failed.";
        if (result.failed > 0) log.warning(summary);
        else log.info(summary);
      }
    } else if (!loggedMissingConfig) {
      log.warning(
        "NOTION_SYNC skipped_missing_config: NOTION_TOKEN or notion_database_id is missing.",
      );
      loggedMissingConfig = true;
    }
  } catch (error) {
    if (report.status === "ok") report.status = "partial";
    report.reason ??= failureReason(error);
    log.warning("NOTION_SYNC " + source + " failed: " + failureReason(error));
  } finally {
    // Persist the seen set after each source that changed it, so an
    // interrupted run keeps the progress already written to Notion.
    if (seenDirty && !indeedPreview) {
      try {
        await saveSeenIds(seen);
        seenDirty = false;
        seenPersisted = true;
      } catch (error) {
        log.warning(
          "Seen IDs could not be saved after " +
            source +
            ": " +
            failureReason(error),
        );
      }
    }
  }
}

let writeChain: Promise<void> = Promise.resolve();
function enqueueWrite(source: JobOffer["source"], offers: JobOffer[]) {
  const task = writeChain.then(() => processSource(source, offers));
  writeChain = task.catch(() => undefined);
}

// Four workers share a collection queue; each finished source joins the
// serialized write queue without waiting for its own write to complete.
let nextSource = 0;
async function collectNext() {
  while (nextSource < jobs.length) {
    const index = nextSource++;
    const job = jobs[index];
    const source = job.sources.find((key) => effectiveSources.includes(key));
    if (source) enqueueWrite(source, await collectSource(job, source));
  }
}
try {
  await Promise.all([collectNext(), collectNext(), collectNext(), collectNext()]);
  await writeChain;
} finally {
  await sharedProxy.close();
}
if (stoppedBy) {
  log.warning(
    "RUN_COLLECTION " +
      JSON.stringify({ status: "incomplete", reason: stoppedBy, requests }),
  );
}
if (totals.matching === 0) {
  log.info("NOTION_SYNC skipped_no_matches: no new offers passed the filters.");
} else if (indeedPreview) {
  if (!loggedPreview) log.info("NOTION_SYNC preview_only: no pages written.");
} else if (notionAuthToken && notionDatabaseId) {
  const status =
    totals.failed === 0
      ? "written"
      : totals.written === 0
        ? "failed"
        : "partial";
  const summary =
    "NOTION_SYNC " +
    status +
    ": " +
    totals.written +
    "/" +
    totals.ready +
    " written, " +
    totals.failed +
    " failed.";
  if (totals.failed > 0) log.warning(summary);
  else log.info(summary);
} else if (!loggedMissingConfig) {
  log.warning(
    "NOTION_SYNC skipped_missing_config: NOTION_TOKEN or notion_database_id is missing.",
  );
}
for (const [source, report] of quality) {
  log.info("SOURCE_QUALITY " + source + ": " + JSON.stringify(report));
}
log.info("RUN_TIMING " + JSON.stringify(timing));
if (!indeedPreview && (seenDirty || !seenPersisted)) await saveSeenIds(seen);

await Actor.exit();

function normalizeGetJob(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

async function runGetJob(
  queries: string[],
  maxItems: number,
  accepts: (offer: JobOffer) => boolean,
): Promise<JobOffer[]> {
  const terms = [...new Set(queries.map(normalizeGetJob).filter(Boolean))].map(
    (query) => query.split(/\s+/),
  );
  const offers = new Map<string, JobOffer>();
  const scrapedAt = new Date().toISOString();
  for (let page = 1; page <= 5 && offers.size < maxItems; page++) {
    const url = new URL("https://getjob.cz/api/jobs/board");
    url.searchParams.set("obor", "IT a technologie");
    url.searchParams.set("strana", String(page));
    try {
      countRequest("listing");
    } catch (error) {
      if (error instanceof CollectionStopped) break;
      throw error;
    }
    const response = await fetch(url, {
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
    if (!response.ok) throw new Error("GetJob HTTP " + response.status);
    const data = (await response.json()) as {
      nabidky?: unknown;
      ma_dalsi?: unknown;
    };
    if (!Array.isArray(data?.nabidky) || typeof data.ma_dalsi !== "boolean") {
      throw new Error("Unexpected GetJob listings format");
    }
    for (const raw of data.nabidky) {
      if (!raw || typeof raw !== "object" || raw.zdroj?.kind !== "vlastni")
        continue;
      const clean = (x: unknown) => (typeof x === "string" ? x.trim() : "");
      const slug = clean(raw.slug);
      const title = clean(raw.title);
      if (!/^[a-z0-9-]+$/.test(slug) || !title) continue;
      const id = "getjob.cz:" + (clean(raw.id) || slug);
      if (offers.has(id)) continue;
      const searchable = normalizeGetJob(
        [title, ...(Array.isArray(raw.tags) ? raw.tags.map(clean) : [])].join(
          " ",
        ),
      );
      if (
        terms.length &&
        !terms.some((words) => words.every((word) => searchable.includes(word)))
      )
        continue;
      const offer: JobOffer = {
        id,
        source: "getjob.cz",
        title,
        url: "https://getjob.cz/prace/" + slug,
        company: clean(raw.company) || null,
        location: clean(raw.location) || null,
        salary:
          raw.mzda?.je_odhad === false ? clean(raw.mzda.text) || null : null,
        query: "",
        scrapedAt,
      };
      if (accepts(offer)) offers.set(id, offer);
      if (offers.size >= maxItems) break;
    }
    if (!data.ma_dalsi) break;
  }
  return [...offers.values()];
}
