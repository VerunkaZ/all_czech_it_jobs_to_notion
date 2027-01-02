import {
  sourceWork,
  reserveRequest,
  failureReason,
  recordSourceError,
} from "./source-work.js";
import { Actor, log } from "apify";
import { load } from "cheerio";
import type { JobOffer } from "./types.js";
import { canonicalId } from "./canonical.js";
import { descriptionFields, missingReasons } from "./description.js";
import {
  extractPageDescription,
  extractEmployerDetailLink,
} from "./page-description.js";
import {
  jobsSecondTarget,
  readPageFollowingOneRedirect,
  type PageResponse,
} from "./page-redirect.js";

// Store Actors used for each source. Their input and output schemas were
// checked with fetch-actor-details before writing this file.
const JOBS_CZ_ACTOR = "shahidirfan/Jobs-cz-Scraper";
const PROFESIA_CZ_ACTOR = "unfenced-group/profesia-cz-scraper";
const STARTUPJOBS_CZ_ACTOR = "tsutseisoftware/startupjobs-scraper";
const LINKEDIN_JOBS_ACTOR = "BHzefUZlZRKWxkTck";
const GLASSDOOR_JOBS_ACTOR = "valig/glassdoor-jobs-scraper";

// Czech city names and the English names some Store Actors resolve.
// Glassdoor needs the English spelling ("Praha" matches nothing there);
// LinkedIn uses the same pairs only to recognise that two configured
// cities are the same place, so it does not search it twice.
const ENGLISH_CITY_NAMES: Record<string, string> = {
  Praha: "Prague",
  Plzeň: "Pilsen",
  "České Budějovice": "Ceske Budejovice",
  "Ústí nad Labem": "Usti nad Labem",
  "Hradec Králové": "Hradec Kralove",
};
const CANONICAL_CITY = new Map(
  Object.entries(ENGLISH_CITY_NAMES).flatMap(([czech, english]) => [
    [czech.toLowerCase(), english],
    [english.toLowerCase(), english],
  ]),
);

// The SDK may omit usageTotalUsd. Only sum amounts actually reported by completed calls.
async function callChild(actorId: string, input: unknown) {
  const work = sourceWork.getStore()?.report;
  if (!work) return Actor.call(actorId, input);
  const child = (work.child ??= { calls: 0, priced: 0, reportedUsd: null });
  child.calls++;
  const run = await Actor.call(actorId, input);
  // Actor.call can resolve with a failed run that still has dataset items.
  if (
    run.status === "FAILED" ||
    run.status === "TIMED-OUT" ||
    run.status === "ABORTED"
  ) {
    child.failed = (child.failed ?? 0) + 1;
    work.reason ??= "child_failed";
  }
  const cost = run.usageTotalUsd;
  if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0) {
    child.priced++;
    child.reportedUsd = (child.reportedUsd ?? 0) + cost;
  }
  return run;
}

// Both child Actors take one query per run. Keep raw rows for the parent's
// quality counters and deduplication, but size the next call by eligible IDs.
async function searchByQuery(
  source: "jobs.cz" | "profesia.cz",
  queries: string[],
  maxItems: number,
  accepts: (offer: JobOffer) => boolean,
  cities: string[] = [],
  queryLimit?: number,
): Promise<JobOffer[]> {
  const downloaded = new Map<string, number>();
  let rawDownloaded = 0;
  const rawCap = maxItems * 10;
  const offers: JobOffer[] = [];
  const eligible = new Set<string>();
  // Search selected cities first, then use remaining slots for remote or unlisted workplaces.
  const locations = [
    ...new Set(cities.map((city) => city.trim()).filter(Boolean)),
    undefined,
  ];
  const searches = locations.flatMap((location) =>
    queries.map((query) => ({ query, location })),
  );
  for (const { query, location } of searches) {
    const used = downloaded.get(query) ?? 0;
    const remaining = queryLimit ? queryLimit - used : maxItems - eligible.size;
    if (remaining <= 0 || rawDownloaded >= rawCap) continue;
    const batch = queryLimit
      ? remaining
      : Math.min(rawCap - rawDownloaded, remaining);
    if (!reserveRequest()) break;
    try {
      const run =
        source === "jobs.cz"
          ? await callChild(JOBS_CZ_ACTOR, {
              keyword: query,
              ...(location ? { location } : {}),
              results_wanted: batch,
              collectDetails: true,
            })
          : await callChild(PROFESIA_CZ_ACTOR, {
              searchQuery: query,
              maxItems: batch,
            });
      const items = await readDataset(run.defaultDatasetId);
      rawDownloaded += items.length;
      log.info(`${source} "${query}": ${items.length} items`);
      if (queryLimit) downloaded.set(query, used + items.length);
      for (const item of queryLimit ? items.slice(0, remaining) : items) {
        const offer = toOffer(source, item, "", query);
        if (!offer.url) continue;
        offers.push(offer);
        if (accepts(offer)) eligible.add(offer.id);
      }
    } catch (error) {
      if (!eligible.size) throw error;
      recordSourceError(error);
      break;
    }
  }
  return offers;
}

export function runJobsCz(
  queries: string[],
  maxItems: number,
  accepts: (offer: JobOffer) => boolean,
  cities: string[] = [],
  queryLimit?: number,
) {
  return searchByQuery(
    "jobs.cz",
    queries,
    maxItems,
    accepts,
    cities,
    queryLimit,
  );
}

export function runProfesiaCz(
  queries: string[],
  maxItems: number,
  accepts: (offer: JobOffer) => boolean,
) {
  return searchByQuery("profesia.cz", queries, maxItems, accepts);
}

/**
 * StartupJobs.cz takes all keywords in one run; maxItems caps the whole run.
 * Details are off to keep the run cheap; the listing fields are enough for Notion.
 */
export async function runStartupJobs(
  queries: string[],
  maxItems: number,
  queryLimit?: number,
  proxyConfiguration?: {
    useApifyProxy: true;
    apifyProxyGroups: [];
  },
): Promise<JobOffer[]> {
  const searchQueries = [...new Set(queries)];
  if (queryLimit && !searchQueries.length) return [];
  if (!reserveRequest()) return [];
  const run = await callChild(STARTUPJOBS_CZ_ACTOR, {
    searchQueries,
    maxItems: queryLimit ? queryLimit * searchQueries.length : maxItems * 10,
    maxItemsPerSearch: queryLimit ?? maxItems * 10,
    includeDetails: false,
    includeCompanyInfo: false,
    includeEmployerRating: false,
    marketOverview: false,
    sendErrorReports: false,
    ...(proxyConfiguration ? { proxyConfiguration } : {}),
  });
  const items = await readDataset(run.defaultDatasetId);
  log.info(
    `startupjobs.cz: ${items.length} items from ${STARTUPJOBS_CZ_ACTOR}`,
  );
  return items.map((item) => toStartupOffer(item, queries.join(", ")));
}

/**
 * LinkedIn's Store Actor accepts one title and location per run, so run each
 * query in each configured city. With no cities, search across Czech Republic.
 * Cities that name the same place ("Praha" and "Prague") are searched once,
 * keeping the first configured spelling. Cities are searched in configured
 * order; the queries for one city run in parallel waves and their results
 * are processed in query order, so the output order and the limits below do
 * not depend on which child run finishes first.
 */
export async function runLinkedInJobs(
  queries: string[],
  maxItems: number,
  cities: string[],
  accepts: (offer: JobOffer) => boolean = () => true,
): Promise<JobOffer[]> {
  const offers: JobOffer[] = [];
  const seenIds = new Set<string>();
  const eligible = new Set<string>();
  // Every returned row is charged, including repeats across searches.
  // The limit counts relevant offers; raw rows are capped at 10x the limit.
  let downloaded = 0;
  const rawCap = maxItems * 10;
  const locations: string[] = [];
  const seenCities = new Set<string>();
  for (const city of cities) {
    const trimmed = city.trim();
    if (!trimmed) continue;
    const key = CANONICAL_CITY.get(trimmed.toLowerCase()) ?? trimmed;
    if (seenCities.has(key)) continue;
    seenCities.add(key);
    locations.push(trimmed);
  }
  if (!locations.length) locations.push("Czech Republic");
  const uniqueQueries = [...new Set(queries)];

  const concurrency = 4;
  let succeeded = false;
  let firstError: unknown;
  let stopped = false;
  for (const location of locations) {
    let index = 0;
    while (!stopped && index < uniqueQueries.length) {
      const remaining = maxItems - eligible.size;
      const rawRemaining = rawCap - downloaded;
      if (remaining <= 0 || rawRemaining <= 0) {
        stopped = true;
        break;
      }
      // A wave never asks for more rows in total than the raw cap has left,
      // and no single search asks for more than the relevant limit has left.
      const wave = uniqueQueries
        .slice(index, index + Math.min(concurrency, rawRemaining))
        .map((query) => ({ query, location }));
      index += wave.length;
      // Reserve the whole wave synchronously before launching any child run,
      // so parallel searches cannot spend the same request-budget slot. A
      // refused reservation truncates the wave and ends the source.
      let reserved = 0;
      while (reserved < wave.length && reserveRequest()) reserved++;
      const batch = wave.slice(0, reserved);
      if (!batch.length) {
        stopped = true;
        break;
      }
      const base = Math.floor(rawRemaining / batch.length);
      const extra = rawRemaining % batch.length;
      const results = await Promise.allSettled(
        batch.map(async ({ query, location }, position) => {
          const run = await callChild(LINKEDIN_JOBS_ACTOR, {
            titles: [query],
            locations: [location],
            rows: Math.min(remaining, base + (position < extra ? 1 : 0)),
            companyProfile: false,
            enrichCompany: false,
          });
          const items = await readDataset(run.defaultDatasetId);
          log.info(
            `linkedin.com "${query}" in "${location}": ${items.length} items from ${LINKEDIN_JOBS_ACTOR}`,
          );
          return items;
        }),
      );
      // One failed search must not lose the others in its wave. Only a source
      // where every search failed reports the failure as its own.
      for (const result of results) {
        if (result.status === "fulfilled") {
          succeeded = true;
          downloaded += result.value.length;
        } else {
          firstError ??= result.reason;
          recordSourceError(result.reason);
        }
      }
      for (const [position, result] of results.entries()) {
        if (result.status !== "fulfilled") continue;
        const { query } = batch[position];
        for (const item of result.value) {
          const plain = [
            item.description_text,
            item.descriptionText,
            item.description,
          ].find(
            (value) =>
              typeof value === "string" &&
              value.trim() &&
              !/<\/?[a-z][^>]*>/i.test(value),
          );
          const offer = toOffer(
            "linkedin.com",
            { ...item, description_text: plain },
            "",
            query,
          );
          if (offer.url && !seenIds.has(offer.id)) {
            seenIds.add(offer.id);
            offers.push(offer);
            if (accepts(offer)) eligible.add(offer.id);
          }
          if (eligible.size >= maxItems) return offers;
        }
      }
      if (reserved < wave.length) stopped = true;
    }
  }
  if (!succeeded && firstError !== undefined) throw firstError;
  return offers;
}

/**
 * Glassdoor's Store Actor accepts one keyword and location per run.
 */
export async function runGlassdoorJobs(
  queries: string[],
  maxItems: number,
  cities: string[],
  accepts: (offer: JobOffer) => boolean = () => true,
): Promise<JobOffer[]> {
  const offers: JobOffer[] = [];
  const eligible = new Set<string>();
  // Every returned row is charged, including repeats across searches.
  // The limit counts relevant offers; raw rows are capped at 10x the limit.
  let downloaded = 0;
  const rawCap = maxItems * 10;
  // Glassdoor resolves locations by their English names; the Czech
  // spelling ("Praha") matches nothing and returns zero rows.
  const locations = (cities.length > 0 ? cities : ["Czech Republic"]).map(
    (city) => ENGLISH_CITY_NAMES[city] ?? city,
  );

  for (const query of queries) {
    for (const location of locations) {
      const remaining = maxItems - eligible.size;
      if (remaining <= 0 || downloaded >= rawCap) return offers;
      if (!reserveRequest()) return offers;
      const run = await callChild(GLASSDOOR_JOBS_ACTOR, {
        keywords: query,
        location,
        limit: Math.min(rawCap - downloaded, remaining),
      });
      const items = await readDataset(run.defaultDatasetId);
      downloaded += items.length;
      log.info(
        `glassdoor.com "${query}" in "${location}": ${items.length} items from ${GLASSDOOR_JOBS_ACTOR}`,
      );
      for (const item of items) {
        const offer = toGlassdoorOffer(item, query);
        if (offer.url && !offers.some((existing) => existing.id === offer.id)) {
          offers.push(offer);
          if (accepts(offer)) eligible.add(offer.id);
        }
        if (eligible.size >= maxItems) return offers;
      }
    }
  }

  return offers;
}

// The child datasets use different names for the same optional text fields.
type StoreItem = Record<string, unknown> &
  Partial<
    Record<
      | "url"
      | "jobUrl"
      | "link"
      | "title"
      | "jobTitle"
      | "position"
      | "name"
      | "company"
      | "companyName"
      | "employer"
      | "employerName"
      | "location"
      | "city"
      | "locationName"
      | "salary"
      | "salaryText"
      | "query",
      string | null
    >
  >;

function toGlassdoorOffer(item: StoreItem, query: string): JobOffer {
  const employer =
    item.employer && typeof item.employer === "object"
      ? (item.employer as Record<string, unknown>)
      : undefined;
  const place =
    item.location && typeof item.location === "object"
      ? (item.location as Record<string, unknown>)
      : undefined;
  const pay =
    item.pay && typeof item.pay === "object"
      ? (item.pay as Record<string, unknown>)
      : undefined;
  const salary =
    pay && typeof pay.min === "number" && typeof pay.max === "number"
      ? `${pay.min}–${pay.max} ${String(pay.currency ?? "")} / ${String(
          pay.period ?? "",
        )}`.trim()
      : undefined;
  const rawDescription =
    typeof item.description_text === "string"
      ? item.description_text
      : typeof item.description === "string"
        ? item.description
        : undefined;
  const descriptionText = rawDescription
    ? (() => {
        const $ = load(rawDescription);
        $("br").replaceWith("\n");
        $("p, li, div, h2, h3, h4").append("\n");
        return $("body")
          .text()
          .replace(/\n{3,}/g, "\n\n")
          .trim();
      })()
    : undefined;
  return toOffer(
    "glassdoor.com",
    {
      ...item,
      ...(descriptionText ? { description_text: descriptionText } : {}),
      title: item.title ?? item.jobTitle ?? item.position ?? item.name,
      company:
        item.company ??
        item.companyName ??
        (typeof employer?.name === "string" ? employer.name : undefined) ??
        item.employerName,
      location:
        (typeof item.location === "string" ? item.location : undefined) ??
        (typeof place?.name === "string" ? place.name : undefined) ??
        item.city ??
        item.locationName,
      salary: item.salary ?? item.salaryText ?? salary,
    },
    item.url ?? item.jobUrl ?? item.link ?? "",
    query,
  );
}

function toStartupOffer(
  item: Record<string, unknown>,
  fallbackQuery: string,
): JobOffer {
  const url: string = String(item.url ?? item.jobUrl ?? item.link ?? "");
  const text = (v: unknown): string | null => {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "object") return JSON.stringify(v);
    return String(v);
  };
  return {
    id: `startupjobs.cz:${url}`,
    source: "startupjobs.cz",
    title: text(item.title ?? item.position ?? item.name) ?? "",
    company: text(item.company ?? item.companyName ?? item.employer),
    location: text(item.location ?? item.city ?? item.town),
    salary: text(item.salary ?? item.salaryText),
    url,
    query: text(item.query ?? item.keyword) ?? fallbackQuery,
    scrapedAt: new Date().toISOString(),
    ...descriptionFields(item),
  };
}

async function readDataset(datasetId: string): Promise<StoreItem[]> {
  const { items } = await Actor.apifyClient.dataset(datasetId).listItems();
  return items;
}

// Jobs.cz can flatten a labelled workplace into a single paragraph.
function jobsWorkplace(text: string | null) {
  if (!text) return null;
  const labels = text.split(
    /(?:^|[\s.!?])(?:lokalita|místo výkonu práce|místo pracoviště)[ \t]*:[ \t]*/iu,
  );
  if (labels.length !== 2) return null;
  const value = labels[1].split(/\n|,[ \t]*hybrid\b/iu)[0].trim();
  const city = /^\p{Lu}[\p{L}-]*(?: (?:\p{Lu}[\p{L}-]*|nad|pod|u|v)){0,4}$/u;
  return city.test(value) ? value : null;
}

/**
 * Maps a raw item from a store Actor into our JobOffer shape.
 * Field names differ per Actor, so this reads the common candidates.
 */
function toOffer(
  source: JobOffer["source"],
  item: StoreItem,
  fallbackUrl: string,
  query: string,
): JobOffer {
  const url: string = item.url ?? item.jobUrl ?? item.link ?? fallbackUrl;
  const title: string = item.title ?? item.position ?? item.name ?? "";
  // Jobs.cz detail pages sometimes return "Detail pozice | <company>" as the company.
  const rawCompany: string | null =
    item.company ?? item.companyName ?? item.employer ?? null;
  const label =
    source === "jobs.cz"
      ? /^(?:.*\s[-–—]\s+)?Detail pozice\s*\|\s*/
      : /^Detail pozice\s*\|\s*/;
  const cleaned = rawCompany ? rawCompany.replace(label, "").trim() : "";
  // Placeholder text like "...kde jinde." is not a company name.
  const company = cleaned && !cleaned.startsWith("...") ? cleaned : null;
  const description = descriptionFields(item);
  let location = item.location ?? item.city ?? null;
  if (source === "jobs.cz" && !location?.trim())
    location = jobsWorkplace(description.descriptionText);
  return {
    id: canonicalId(url),
    source,
    title,
    company,
    location,
    salary: item.salary ?? item.salaryText ?? null,
    url,
    query: item.query ?? query,
    scrapedAt: new Date().toISOString(),
    ...description,
  };
}
/** Fetch every public offer detail and follow at most one redirect. No scripts, cookies, or credentials. */
export async function enrichOffersForNotion(
  offers: JobOffer[],
  onDetailRequest?: (source: JobOffer["source"]) => void,
  proxyDispatcherFor?: (
    source: JobOffer["source"],
  ) => Promise<unknown | undefined>,
): Promise<JobOffer[]> {
  const { Resolver } = await import("node:dns/promises");
  const { request } = await import("node:https");
  const { BlockList, isIP } = await import("node:net");
  const blockedV4 = new BlockList();
  for (const [address, bits] of [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.0.2.0", 24],
    ["192.88.99.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["198.51.100.0", 24],
    ["203.0.113.0", 24],
    ["224.0.0.0", 3],
  ] as const)
    blockedV4.addSubnet(address, bits, "ipv4");
  const globalV6 = new BlockList();
  globalV6.addSubnet("2000::", 3, "ipv6");
  const blockedV6 = new BlockList();
  for (const [address, bits] of [
    ["2001::", 23],
    ["2001:db8::", 32],
    ["2002::", 16],
    ["3fff::", 20],
  ] as const)
    blockedV6.addSubnet(address, bits, "ipv6");

  const resolver = new Resolver({ timeout: 1800, tries: 1 });
  const blockedOrigins = new Set<string>();
  const dns = new Map<string, Promise<string | undefined>>();
  const results = new Array<JobOffer>(offers.length);
  const counts = {
    complete: 0,
    missing: 0,
    redirects: 0,
    secondRedirect: 0,
    refused: 0,
  };
  const maxBytes = 2_000_000;
  const validUrl = (u: URL): boolean =>
    u.protocol === "https:" &&
    !u.port &&
    !u.username &&
    !u.password &&
    u.hostname.includes(".") &&
    !u.hostname.endsWith(".") &&
    !isIP(u.hostname) &&
    !u.hostname.startsWith("[") &&
    !/(?:^|\.)(?:indeed\.com|linkedin\.com|glassdoor\.com|inwork\.cz|tip-prace\.cz)$/i.test(
      u.hostname,
    ) &&
    !/\.(?:localhost|local|internal|onion|test|invalid)$/.test(u.hostname);

  function resolvePublic(host: string) {
    let pending = dns.get(host);
    if (!pending) {
      pending = Promise.allSettled([
        resolver.resolve4(host),
        resolver.resolve6(host),
      ]).then((answers) => {
        const addresses = answers.flatMap((a) =>
          a.status === "fulfilled" ? a.value : [],
        );
        if (
          !addresses.length ||
          addresses.some((a) =>
            isIP(a) === 4
              ? blockedV4.check(a, "ipv4")
              : isIP(a) !== 6 ||
                !globalV6.check(a, "ipv6") ||
                blockedV6.check(a, "ipv6"),
          )
        )
          return undefined;
        return addresses[0];
      });
      dns.set(host, pending);
    }
    return pending;
  }

  async function readPage(
    url: URL,
    source: JobOffer["source"],
  ): Promise<PageResponse> {
    const direct = await readPageDirect(url, source);
    // External employer pages linked from these boards sometimes refuse
    // direct requests; retry once through the datacenter proxy when the
    // source is selected for it in proxySources.
    if (
      direct.html === undefined &&
      ["asociace.ai", "datatalk.cz", "junior.guru"].includes(source) &&
      proxyDispatcherFor
    ) {
      const viaProxy = await readPageViaProxy(url, source);
      if (viaProxy.html !== undefined || viaProxy.location) return viaProxy;
    }
    return direct;
  }

  async function readPageViaProxy(
    url: URL,
    source: JobOffer["source"],
  ): Promise<PageResponse> {
    if (!validUrl(url)) return { status: 0 };
    const dispatcher = await proxyDispatcherFor?.(source);
    if (!dispatcher) return { status: 0 };
    onDetailRequest?.(source);
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: {
        Accept: "text/html",
        "User-Agent": "all-czech-it-jobs-to-notion",
      },
      dispatcher,
    } as RequestInit);
    const status = response.status;
    if (
      status !== 200 ||
      !response.headers.get("content-type")?.toLowerCase().includes("text/html")
    ) {
      await response.body?.cancel();
      return {
        status,
        location: response.headers.get("location") ?? undefined,
      };
    }
    const html = await response.text();
    if (html.length > maxBytes) return { status, tooLarge: true };
    return { status, html };
  }

  async function readPageDirect(
    url: URL,
    source: JobOffer["source"],
  ): Promise<PageResponse> {
    if (!validUrl(url) || blockedOrigins.has(url.origin)) return { status: 0 };
    const pinned = await resolvePublic(url.hostname);
    if (!pinned || blockedOrigins.has(url.origin)) return { status: 0 };
    const family = isIP(pinned) as 4 | 6;
    return new Promise((resolve, reject) => {
      onDetailRequest?.(source);
      const req = request(
        url,
        {
          agent: false,
          family,
          signal: AbortSignal.timeout(7000),
          // Use the validated address without a second DNS lookup, while retaining TLS hostname verification.
          lookup: (_host, _options, callback) => callback(null, pinned, family),
          headers: {
            Accept: "text/html",
            "Accept-Encoding": "identity",
            "User-Agent": "all-czech-it-jobs-to-notion",
          },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if ([401, 403, 429].includes(status)) blockedOrigins.add(url.origin);
          if (
            status !== 200 ||
            !res.headers["content-type"]?.toLowerCase().includes("text/html") ||
            (res.headers["content-encoding"] &&
              res.headers["content-encoding"] !== "identity")
          ) {
            res.destroy();
            resolve({ status, location: res.headers.location });
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxBytes) {
              resolve({ status, tooLarge: true });
              res.destroy();
            } else chunks.push(chunk);
          });
          res.once("end", () =>
            resolve({ status, html: Buffer.concat(chunks).toString("utf8") }),
          );
          res.once("error", reject);
          res.once("aborted", () => reject(new Error("Incomplete response")));
        },
      );
      req.once("error", reject);
      req.end();
    });
  }

  function readDescription(page: PageResponse, url: URL, offer: JobOffer) {
    if (!page.status || [401, 403, 429].includes(page.status)) counts.refused++;
    if (page.html === undefined) {
      offer.descriptionIssue = page.tooLarge ? "too_large" : "fetch_failed";
      return;
    }
    offer.descriptionText = extractPageDescription(
      page.html,
      url,
      offer.title,
      () => {
        offer.descriptionIssue = "truncated";
      },
      offer.source === "jobs.cz" || offer.source === "jobstack.it"
        ? offer
        : undefined,
    );
    if (offer.source === "jobs.cz" && !offer.location?.trim())
      offer.location = jobsWorkplace(offer.descriptionText);
    if (offer.descriptionText) delete offer.descriptionIssue;
  }

  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, offers.length) }, async () => {
      while (next < offers.length) {
        const index = next++;
        const offer = offers[index];
        const copy: JobOffer = {
          ...offer,
          ...descriptionFields({ description_text: offer.descriptionText }),
        };
        results[index] = copy;
        // A source-native description needs no second source-page request. Manual imports and restricted origins are never probed here.
        if (copy.descriptionText) {
          counts.complete++;
          continue;
        }
        if (
          [
            "indeed.com",
            "linkedin.com",
            "glassdoor.com",
            "inwork.cz",
            "tip-prace.cz",
          ].includes(offer.source)
        ) {
          counts.missing++;
          continue;
        }
        try {
          let url = new URL(offer.url);
          if (
            offer.source === "jobs.cz" &&
            ["www.jobs.cz", "jobs.cz"].includes(url.hostname) &&
            validUrl(url) &&
            /^\/rpd\/\d+$/.test(url.pathname)
          )
            url.pathname += "/";
          const fetched = await readPageFollowingOneRedirect(url, (target) =>
            readPage(target, offer.source),
          );
          const nextUrl =
            offer.source === "jobs.cz" ? jobsSecondTarget(url, fetched) : null;
          url = nextUrl ?? fetched.url;
          const page = nextUrl
            ? await readPage(nextUrl, offer.source)
            : fetched.page;
          if (fetched.redirected) counts.redirects++;
          if (fetched.secondRedirect) counts.secondRedirect++;
          if (offer.source === "jobs.cz" && page.html === undefined) {
            const stopped = fetched.secondRedirect && !nextUrl;
            const reason = stopped
              ? "second_redirect"
              : page.tooLarge
                ? "too_large"
                : "http_" + page.status;
            log.warning("NOTION_DESCRIPTION jobs.cz: " + reason);
          }
          readDescription(page, url, copy);
          if (copy.descriptionText && fetched.redirected)
            copy.resolvedUrl = url.href;
          if (page.html && !copy.descriptionText && !fetched.redirected) {
            const linked = extractEmployerDetailLink(
              page.html,
              url,
              offer.title,
            );
            // This explicit destination consumes the same one-hop budget; no further redirect.
            if (linked) {
              const detail = await readPage(linked, offer.source);
              readDescription(detail, linked, copy);
              if (copy.descriptionText) copy.resolvedUrl = linked.href;
            }
          }
        } catch (error) {
          copy.descriptionIssue = "fetch_failed";
          log.warning(
            `NOTION_DESCRIPTION ${offer.source}: ${failureReason(error)}`,
          );
        }
        if (copy.descriptionText) counts.complete++;
        else counts.missing++;
      }
    }),
  );
  log.info(
    "NOTION_DESCRIPTION " +
      JSON.stringify({ ...counts, missingReasons: missingReasons(results) }),
  );
  return results;
}
