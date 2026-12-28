import {
  sourceWork,
  countRequest,
  CollectionStopped,
  failureReason,
  type CollectionLimit,
  type SourceWork,
} from "./source-work.js";
import process from "node:process";
import { Actor, log } from "apify";

import {
  loadSeenIds,
  saveSeenIds,
  filterNew,
  deduplicateOffers,
} from "./dedup.js";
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

function normalizeSearchQueries(queries: readonly string[]): string[] {
  const unique = new Map<string, string>();
  for (const query of queries) {
    const normalized = query.trim().replace(/\s+/g, " ");
    const key = normalized.normalize("NFKC").toLowerCase();
    if (normalized && !unique.has(key)) unique.set(key, normalized);
  }
  return [...unique.values()];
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
  searchQueries,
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
const effectiveSearchQueries = normalizeSearchQueries(
  searchQueries ?? keywords,
);

// Enforce a single result budget per parser, not per search term.
if (
  !Number.isSafeInteger(maxItemsPerSource) ||
  maxItemsPerSource < 1 ||
  maxItemsPerSource > 500
) {
  throw new Error("maxItemsPerSource must be an integer from 1 to 500");
}
const sourceLimit = maxItemsPerSource;
const shouldBackfill = input.descriptionBackfill === true;
// Independent new and repair slots; adapter scans remain bounded.
const adapterLimit = shouldBackfill
  ? Math.min(500, sourceLimit * 2)
  : sourceLimit;
const manualIndeed =
  Array.isArray(input.indeedExport) && input.indeedExport.length > 0;
if (
  !manualIndeed &&
  (!Array.isArray(sources) ||
    sources.some((source) => typeof source !== "string"))
) {
  throw new Error("sources must be an array of source IDs");
}
const effectiveSources: JobOffer["source"][] = manualIndeed
  ? ["indeed.com"]
  : [...new Set<JobOffer["source"]>(sources)];
const indeedPreview = manualIndeed && input.indeedExportWriteToNotion !== true;
const uniqueQueries = effectiveSearchQueries;
const jobs: ReadonlyArray<{
  sources: ReadonlyArray<JobOffer["source"]>;
  run: () => Promise<JobOffer[]>;
}> = [
  {
    sources: ["indeed.com"],
    run: async () =>
      parseIndeedExport(
        input.indeedExport ?? [],
        adapterLimit,
        acceptsLegacyOffer,
      ),
  },
  {
    sources: ["jobs.cz"],
    run: () => runJobsCz(uniqueQueries, adapterLimit, cities),
  },
  {
    sources: ["profesia.cz"],
    run: () => runProfesiaCz(uniqueQueries, adapterLimit),
  },
  {
    sources: ["getjob.cz"],
    run: () =>
      runGetJob(effectiveSearchQueries, adapterLimit, acceptsLegacyOffer),
  },
  {
    sources: ["junior.guru"],
    run: () => runJuniorGuru(effectiveSearchQueries, fetchText),
  },
  {
    sources: ["datatalk.cz"],
    run: () => runDatatalk(fetchText, effectiveSearchQueries),
  },
  {
    sources: ["titans.cz", "join.titans.eu"],
    run: () =>
      runTitans(adapterLimit, shouldBackfill ? new Set() : existingNotionUrls),
  },
  {
    sources: ["startupjobs.cz"],
    run: () =>
      runStartupJobs(effectiveSearchQueries, adapterLimit, cities, keywords),
  },
  {
    sources: ["linkedin.com"],
    run: () => runLinkedInJobs(effectiveSearchQueries, adapterLimit, cities),
  },
  {
    sources: ["glassdoor.com"],
    run: () =>
      runGlassdoorJobs(uniqueQueries, adapterLimit, [...new Set(cities)]),
  },
  {
    sources: ["cooljobs.eu"],
    run: () => runCooljobs(adapterLimit, acceptsCandidate, acceptsLegacyOffer),
  },
  {
    sources: ["jobsik.cz"],
    run: () => runJobsik(adapterLimit, countsTowardLimit),
  },
  { sources: ["jobstack.it"], run: () => runJobstack(effectiveSearchQueries) },
  { sources: ["inwork.cz"], run: () => runInwork() },
  {
    sources: ["cocuma.cz"],
    run: () => runCocuma(uniqueQueries, 1, adapterLimit, cities),
  },
  { sources: ["prace-brigady.cz"], run: () => runPraceBrigady() },
  { sources: ["jenfirmy.cz"], run: () => runJenFirmy() },
  { sources: ["prace.katalog.cz"], run: () => runPraceKatalog() },
  { sources: ["tip-prace.cz"], run: () => runTipPrace(adapterLimit) },
  {
    sources: ["cz.jooble.org"],
    run: () => runJooble(effectiveSearchQueries, undefined, undefined, cities),
  },
  {
    sources: ["asociace.ai"],
    run: () => runAsociaceAi(fetchText, adapterLimit, acceptsLegacyOffer),
  },
  {
    sources: ["jenprace.cz"],
    run: () => runJenPrace(fetchText, adapterLimit, acceptsLegacyOffer),
  },
  {
    sources: ["dobraprace.cz"],
    run: () => runDobraPrace(fetchText, adapterLimit, acceptsLegacyOffer),
  },
  {
    sources: ["mpsv.cz"],
    run: () => runMpsv(adapterLimit, acceptsLegacyOffer),
  },
  {
    sources: ["atmoskop.cz"],
    run: () => runAtmoskop(adapterLimit, acceptsLegacyOffer),
  },
  {
    sources: ["contractors.cz"],
    run: () =>
      runContractors(
        adapterLimit,
        acceptsLegacyOffer,
        undefined,
        acceptsCandidate,
      ),
  },
  {
    sources: ["lever.co"],
    run: () =>
      runLever(
        adapterLimit,
        acceptsLegacyOffer,
        input.leverBoards ?? DEFAULT_LEVER_BOARDS,
      ),
  },
  {
    sources: ["greenhouse.io"],
    run: () =>
      runGreenhouse(
        adapterLimit,
        acceptsLegacyOffer,
        input.greenhouseBoards ?? DEFAULT_GREENHOUSE_BOARDS,
      ),
  },
  {
    sources: ["itjobs.cz"],
    run: () =>
      runItjobs(adapterLimit, acceptsLegacyOffer, undefined, acceptsCandidate),
  },
  {
    sources: ["manpowerit.cz"],
    run: () =>
      runManpower(
        adapterLimit,
        acceptsLegacyOffer,
        undefined,
        acceptsCandidate,
      ),
  },
  {
    sources: ["hitprace.cz"],
    run: () => runHitPrace(fetchText, cities, adapterLimit, acceptsLegacyOffer),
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
const refusedSources = new Set(["inwork.cz", "tip-prace.cz"]);
const lookupStart = performance.now();
if (notionAuthToken && notionDatabaseId && !indeedPreview) {
  const writingSources = effectiveSources
    .filter((id) => !refusedSources.has(id))
    .map((id) => (id === "join.titans.eu" ? "titans.cz" : id));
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
// Early-capped adapters must reserve separate eligible new and repair slots.
const admitted = new Map<string, Set<string>>();
const acceptsLegacyOffer = (offer: JobOffer) => {
  if (
    !matchesCity(offer, cities) ||
    !matchesFilters(offer, keywords, excludeKeywords)
  )
    return false;
  const pages = existingIds(offer);
  if (!shouldBackfill) return pages.length === 0;
  if (
    pages.length > 1 ||
    (!pages.length && (seen.has(offer.id) || seen.has(canonicalId(offer.url))))
  )
    return false;
  const key = `${offer.source}:${pages.length ? "repair" : "new"}`;
  const ids = admitted.get(key) ?? new Set<string>();
  const id = pages[0] ?? canonicalId(offer.url);
  if (!ids.has(id) && ids.size >= sourceLimit) return false;
  ids.add(id);
  admitted.set(key, ids);
  return true;
};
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
  discovery: "complete" | "empty" | "partial" | "failed" | "skipped";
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
    discovery: "empty",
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
  if (refusedSources.has(source)) {
    report.status = "skipped";
    report.discovery = "skipped";
    report.reason = "access_refused";
    return [];
  }
  const limit = collectionLimit();
  if (limit) {
    report.limitedBy = limit;
    report.status = "skipped";
    report.discovery = "skipped";
    return [];
  }
  const started = performance.now();
  try {
    const offers = await sourceWork.run({ report, reserve }, job.run);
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
    report.discovery =
      report.status === "failed"
        ? "failed"
        : report.status === "partial"
          ? "partial"
          : offers.length === 0
            ? "empty"
            : "complete";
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
      report.discovery = "partial";
      return [];
    }
    report.status = "failed";
    report.discovery = "failed";
    report.reason ??= failureReason(error);
    log.warning("SOURCE_RESULT " + source + ": failed " + report.reason);
    return [];
  } finally {
    report.collectionMs = Math.round(performance.now() - started);
  }
}

// Two workers share a queue. Completion order must not decide which source wins a duplicate.
const bySource: JobOffer[][] = [];
let nextSource = 0;
async function collectNext() {
  while (nextSource < jobs.length) {
    const index = nextSource++;
    const job = jobs[index];
    const source = job.sources.find((key) => effectiveSources.includes(key));
    if (source) bySource[index] = await collectSource(job, source);
  }
}
await Promise.all([collectNext(), collectNext()]);
if (stoppedBy) {
  log.warning(
    "RUN_COLLECTION " +
      JSON.stringify({ status: "incomplete", reason: stoppedBy, requests }),
  );
}
const collected = bySource.flat();

// A vacancy may appear under several queries or sources. Spend one slot per eligible identity.
const fresh = new Set(filterNew(collected, seen));
const matching: JobOffer[] = [];
const candidates: JobOffer[] = [];
const backfillPageIds = new Set<string>();
const distinct = new Set(deduplicateOffers(collected));
for (const offer of collected) {
  if (!distinct.has(offer)) reportFor(offer.source).duplicates++;
}
// Keep source priority, then share a source's quota across its surviving search terms.
function fairTake(offers: JobOffer[], limit: number): JobOffer[] {
  if (offers.length <= limit) return offers;
  const groups = new Map<string, JobOffer[]>();
  for (const offer of offers) {
    const group = groups.get(offer.query) ?? [];
    group.push(offer);
    groups.set(offer.query, group);
  }
  const chosen: JobOffer[] = [];
  for (let i = 0; chosen.length < limit; i++) {
    for (const group of groups.values()) {
      if (group[i]) chosen.push(group[i]);
      if (chosen.length === limit) break;
    }
  }
  return chosen;
}
const eligibleBySource = new Map<
  SourceQuality,
  { fresh: JobOffer[]; repairs: JobOffer[] }
>();
for (const offer of distinct) {
  const report = reportFor(offer.source);
  const pages = existingIds(offer);
  const repair = shouldBackfill && pages.length === 1;
  if (!repair && (pages.length || !fresh.has(offer))) {
    report.duplicates++;
    continue;
  }
  const group = eligibleBySource.get(report) ?? { fresh: [], repairs: [] };
  if (repair) group.repairs.push(offer);
  else group.fresh.push(offer);
  eligibleBySource.set(report, group);
}
for (const [report, group] of eligibleBySource) {
  const uniquePages = new Set(backfillPageIds);
  const repairs = group.repairs.filter((offer) => {
    const page = existingIds(offer)[0];
    if (uniquePages.has(page)) return false;
    uniquePages.add(page);
    return true;
  });
  for (const offer of fairTake(repairs, sourceLimit)) {
    backfillPageIds.add(existingIds(offer)[0]);
    report.backfillCandidates++;
    report.kept++;
    candidates.push(withDescriptionField(offer));
  }
  for (const offer of fairTake(group.fresh, sourceLimit)) {
    report.kept++;
    report.matched++;
    matching.push(withDescriptionField(offer));
  }
}
log.info(
  "Collected " +
    collected.length +
    " relevant offers, " +
    matching.length +
    " new within source limits",
);

async function enrich(offers: JobOffer[]) {
  const started = performance.now();
  const { enrichOffersForNotion } = await import("./sources.js");
  const result = await enrichOffersForNotion(
    offers,
    (source) => reportFor(source).detailRequests++,
  );
  timing.enrichmentMs += Math.round(performance.now() - started);
  return result;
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

let writtenToNotion: JobOffer[] = [];
// Exact known posting URLs only. Opt-in, never create a new page in the backfill branch.
if (shouldBackfill && notionAuthToken && notionDatabaseId && !indeedPreview) {
  const enriched = await enrich(candidates);
  const outcomes: Record<string, number> = {};
  for (const offer of enriched) {
    const status = await backfill(offer, notionAuthToken);
    outcomes[status] = (outcomes[status] ?? 0) + 1;
    if (status === "written") {
      seen.add(offer.id);
      seen.add(canonicalId(offer.url));
    }
  }
  log.info("NOTION_BACKFILL " + JSON.stringify(outcomes));
}

if (matching.length === 0) {
  log.info("NOTION_SYNC skipped_no_matches: no new offers passed the filters.");
} else {
  const token = process.env.NOTION_TOKEN;
  const enriched =
    token && notionDatabaseId && !indeedPreview
      ? await enrich(matching)
      : matching;
  const ready = filterNew(enriched, seen).filter(
    (offer) => !existingIds(offer).length,
  );
  if (shouldBackfill && token && notionDatabaseId && !indeedPreview) {
    for (const offer of deduplicateOffers(enriched).filter(
      (o) => existingIds(o).length === 1,
    )) {
      const report = reportFor(offer.source);
      const page = existingIds(offer)[0];
      if (report.backfillCandidates >= sourceLimit || backfillPageIds.has(page))
        continue;
      report.backfillCandidates++;
      backfillPageIds.add(page);
      const result = await backfill(offer, token);
      log.info("NOTION_ALIAS_BACKFILL " + result);
    }
  }
  const coverage = new Map<string, JobOffer[]>();
  for (const offer of ready) {
    const group = coverage.get(offer.source) ?? [];
    group.push(offer);
    coverage.set(offer.source, group);
  }
  for (const [source, group] of coverage) {
    const reasons = missingReasons(group);
    const missing = Object.values(reasons).reduce(
      (sum, count) => sum + count,
      0,
    );
    log.info(
      "DESCRIPTION_COVERAGE " +
        source +
        ": " +
        JSON.stringify({
          complete: group.length - missing,
          missing,
          missingReasons: reasons,
        }),
    );
  }
  if (ready.length)
    await Actor.pushData(
      ready.map(
        ({
          descriptionText: _descriptionText,
          descriptionIssue: _issue,
          ...metadata
        }) => metadata,
      ),
    );
  if (indeedPreview) {
    log.info("NOTION_SYNC preview_only: no pages written.");
  } else if (token && notionDatabaseId) {
    const result = await pushToNotion(
      ready,
      token,
      notionDatabaseId,
      recordWrite,
    );
    writtenToNotion = result.written;
    const status =
      result.failed === 0
        ? "written"
        : result.created === 0
          ? "failed"
          : "partial";
    const summary =
      "NOTION_SYNC " +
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
  } else {
    log.warning(
      "NOTION_SYNC skipped_missing_config: NOTION_TOKEN or notion_database_id is missing.",
    );
  }
}

// Mark as seen only the offers written to Notion.
for (const job of writtenToNotion) {
  // A card with missing text is pending, not a fully processed posting.
  const report = reportFor(job.source);
  if (buildDescriptionToggle(job)) {
    seen.add(job.id);
    seen.add(canonicalId(job.url));
    if (job.resolvedUrl) seen.add(canonicalId(job.resolvedUrl));
    report.writtenWithText++;
  } else {
    report.writtenWithoutText++;
  }
  report.written++;
}
for (const [source, report] of quality) {
  log.info("SOURCE_QUALITY " + source + ": " + JSON.stringify(report));
}
log.info("RUN_TIMING " + JSON.stringify(timing));
if (!indeedPreview) await saveSeenIds(seen);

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
