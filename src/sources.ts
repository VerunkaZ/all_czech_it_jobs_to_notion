import {
  sourceWork,
  reserveRequest,
  failureReason,
  recordSourceError,
} from "./source-work.js";
import { Actor, log } from "apify";
import type { JobOffer } from "./types.js";
import { canonicalId } from "./canonical.js";
import { descriptionFields, missingReasons } from "./description.js";
import { matchesCity } from "./filters.js";
import {
  extractPageDescription,
  extractEmployerDetailLink,
} from "./page-description.js";
import {
  readPageFollowingOneRedirect,
  type PageResponse,
} from "./page-redirect.js";

// Store Actors used for each source. Their input and output schemas were
// checked with fetch-actor-details before writing this file.
const JOBS_CZ_ACTOR = "shahidirfan/Jobs-cz-Scraper";
const PROFESIA_CZ_ACTOR = "unfenced-group/profesia-cz-scraper";
const STARTUPJOBS_CZ_ACTOR = "tsutseisoftware/startupjobs-scraper";
const LINKEDIN_JOBS_ACTOR = "BHzefUZlZRKWxkTck";
const GLASSDOOR_JOBS_ACTOR = "t2FNNV3J6mvckgV2g";

// The SDK may omit usageTotalUsd. Only sum amounts actually reported by completed calls.
async function callChild(actorId: string, input: unknown) {
  const work = sourceWork.getStore()?.report;
  if (!work) return Actor.call(actorId, input);
  const child = (work.child ??= { calls: 0, priced: 0, reportedUsd: null });
  child.calls++;
  let run: Awaited<ReturnType<typeof Actor.call>>;
  try {
    run = await Actor.call(actorId, input);
  } catch (error) {
    child.failed = (child.failed ?? 0) + 1;
    work.reason ??= failureReason(error);
    throw error;
  }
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

// Both child Actors take one query per run. Run each distinct supplied query
// once; the parent applies the per-source result cap after filtering/deduping.
async function searchByQuery(
  source: "profesia.cz",
  queries: string[],
  maxItems: number,
): Promise<JobOffer[]> {
  const offers: JobOffer[] = [];
  let completedCalls = 0;
  let firstError: unknown;
  for (const query of queries) {
    if (!reserveRequest()) break;
    try {
      const run = await callChild(PROFESIA_CZ_ACTOR, {
        searchQuery: query,
        maxItems,
        fetchDetails: true,
      });
      const items = await readDataset(run.defaultDatasetId);
      completedCalls++;
      log.info(`${source} "${query}": ${items.length} items`);
      for (const item of items) {
        const offer = toOffer(source, item, "", query);
        if (!offer.url) continue;
        offers.push(offer);
      }
    } catch (error) {
      firstError ??= error;
      recordSourceError(error);
    }
  }
  if (completedCalls === 0 && firstError) throw firstError;
  return offers;
}

function uniqueCities(cities: string[]): string[] {
  const values = new Map<string, string>();
  for (const city of cities) {
    const clean = city.trim();
    if (!clean) continue;
    const key = clean.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    if (!values.has(key)) values.set(key, clean);
  }
  return [...values.values()];
}

export async function runJobsCz(
  queries: string[],
  maxItems: number,
  cities: string[] = [],
): Promise<JobOffer[]> {
  const selectedCities = uniqueCities(cities);
  const locations: (string | undefined)[] = selectedCities.length
    ? [...selectedCities, undefined]
    : [undefined];
  const offers = new Map<string, JobOffer>();
  let completedCalls = 0;
  let firstError: unknown;
  for (const query of queries) {
    for (const location of locations) {
      if (!reserveRequest()) return [...offers.values()];
      try {
        const run = await callChild(JOBS_CZ_ACTOR, {
          keyword: query,
          ...(location ? { location } : {}),
          results_wanted: maxItems,
          collectDetails: true,
        });
        const items = await readDataset(run.defaultDatasetId);
        completedCalls++;
        log.info(
          `jobs.cz "${query}"${location ? ` in "${location}"` : " without a city filter"}: ${items.length} items`,
        );
        for (const item of items) {
          const offer = toOffer("jobs.cz", item, "", query);
          if (!offer.url || !matchesCity(offer, selectedCities)) continue;
          const previous = offers.get(offer.id);
          if (!previous || (!previous.descriptionText && offer.descriptionText))
            offers.set(offer.id, offer);
        }
      } catch (error) {
        firstError ??= error;
        recordSourceError(error);
      }
    }
  }
  if (completedCalls === 0 && firstError) throw firstError;
  return [...offers.values()];
}

export function runProfesiaCz(queries: string[], maxItems: number) {
  return searchByQuery("profesia.cz", queries, maxItems);
}

/**
 * StartupJobs.cz takes all keywords in one run; maxItemsPerSearch caps each keyword.
 * Details are off to keep the run cheap; the listing fields are enough for Notion.
 */
export async function runStartupJobs(
  queries: string[],
  maxItems: number,
  cities: string[] = [],
  titleKeywords: string[] = [],
): Promise<JobOffer[]> {
  if (!queries.length) return [];
  const locations = uniqueCities(cities);
  const passInputs: Record<string, unknown>[] = locations.length
    ? [{ locations, includeRemoteJobs: true }, {}]
    : [{}];
  const offers = new Map<string, JobOffer>();
  let completedCalls = 0;
  let firstError: unknown;
  for (const filters of passInputs) {
    if (!reserveRequest()) break;
    try {
      const run = await callChild(STARTUPJOBS_CZ_ACTOR, {
        searchQueries: [...new Set(queries)],
        titleKeywords: [...new Set(titleKeywords)],
        // The actor's exclusion is substring based; shared filtering is whole-word.
        // Keep the shared filter authoritative to avoid dropping titles like "seniority".
        ...filters,
        maxItems: maxItems * queries.length,
        maxItemsPerSearch: maxItems,
        includeDetails: true,
        descriptionMaxLength: 0,
        includeCompanyInfo: false,
        includeEmployerRating: false,
        marketOverview: false,
        onlyNewOrChanged: false,
        includeRemovedJobs: false,
        sendErrorReports: false,
      });
      const items = await readDataset(run.defaultDatasetId);
      completedCalls++;
      log.info(
        `startupjobs.cz: ${items.length} items from ${STARTUPJOBS_CZ_ACTOR}`,
      );
      for (const item of items) {
        const offer = toStartupOffer(item, queries.join(", "));
        if (!offer.url || !matchesCity(offer, locations)) continue;
        if (!offers.has(offer.id)) offers.set(offer.id, offer);
      }
    } catch (error) {
      firstError ??= error;
      recordSourceError(error);
    }
  }
  if (completedCalls === 0 && firstError) throw firstError;
  return [...offers.values()];
}

/**
 * LinkedIn's Store Actor accepts one title and location per run, so run each
 * query in each configured city. With no cities, search across Czech Republic.
 */
export async function runLinkedInJobs(
  queries: string[],
  maxItems: number,
  cities: string[],
): Promise<JobOffer[]> {
  const offers = new Map<string, JobOffer>();
  const selected = uniqueCities(cities);
  const locations = selected.length ? selected : ["Czech Republic"];
  if (maxItems < 1) return [];
  let completedCalls = 0;
  let firstError: unknown;
  for (const query of new Set(queries)) {
    for (const location of locations) {
      if (!reserveRequest()) return [...offers.values()];
      try {
        const run = await callChild(LINKEDIN_JOBS_ACTOR, {
          titles: [query],
          locations: [location],
          rows: maxItems,
          companyProfile: false,
          enrichCompany: false,
        });
        const items = await readDataset(run.defaultDatasetId);
        completedCalls++;
        log.info(
          `linkedin.com "${query}" in "${location}": ${items.length} items`,
        );
        for (const item of items) {
          const offer = toOffer("linkedin.com", item, "", query);
          if (!offer.url) continue;
          const previous = offers.get(offer.id);
          if (!previous || (!previous.descriptionText && offer.descriptionText))
            offers.set(offer.id, offer);
        }
      } catch (error) {
        firstError ??= error;
        recordSourceError(error);
      }
    }
  }
  if (!completedCalls && firstError) throw firstError;
  return [...offers.values()];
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
  const places = uniqueCities(cities);
  const locations = places.length ? places : ["Czech Republic"];
  if (maxItems < 1) return offers;

  const blocked = (message: string) =>
    /\bauth(?:entication)?[-_ ]failed\b|cookie.{0,80}(?:failed|HTTP 502|503|403)|\bHTTP (?:401|403|429)\b/i.test(
      message,
    );
  function recordBlocked() {
    const work = sourceWork.getStore()?.report;
    if (work) work.reason = "child_auth_failed";
  }
  for (const query of new Set(queries)) {
    for (const location of locations) {
      if (!reserveRequest()) return offers;
      try {
        const run = await callChild(GLASSDOOR_JOBS_ACTOR, {
          keyword: query,
          maxItems,
          country: "https://www.glassdoor.com",
          location,
          scrapeDetails: true,
          scrapeCompanyDetails: false,
          salaryBenchmark: false,
        });
        const hardStop =
          run.status === "FAILED" && blocked(run.statusMessage ?? "");
        const items = run.defaultDatasetId
          ? await readDataset(run.defaultDatasetId)
          : [];
        log.info(
          `glassdoor.com "${query}" in "${location}": ${items.length} items`,
        );
        for (const item of items) {
          const offer = toGlassdoorOffer(item, query);
          if (offer.url && !offers.some((existing) => existing.id === offer.id))
            offers.push(offer);
        }
        if (hardStop) {
          recordBlocked();
          return offers;
        }
      } catch (error) {
        recordSourceError(error);
        if (error instanceof Error && blocked(error.message)) {
          recordBlocked();
          return offers;
        }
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
  return toOffer(
    "glassdoor.com",
    {
      ...item,
      title: item.title ?? item.jobTitle ?? item.position ?? item.name,
      company:
        item.company ?? item.companyName ?? item.employer ?? item.employerName,
      location: item.location ?? item.city ?? item.locationName,
      salary: item.salary ?? item.salaryText,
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
    ...descriptionFields({
      ...item,
      description_text: item.description_text ?? item.description,
    }),
  };
}

async function readDataset(datasetId: string): Promise<StoreItem[]> {
  const { items } = await Actor.apifyClient.dataset(datasetId).listItems();
  return items;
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
  const cleaned = rawCompany
    ? rawCompany.replace(/^Detail pozice\s*\|\s*/, "").trim()
    : "";
  // Placeholder text like "...kde jinde." is not a company name.
  const company = cleaned && !cleaned.startsWith("...") ? cleaned : null;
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
    ...descriptionFields(item),
  };
}
/** Fetch every public offer detail and follow at most one redirect. No scripts, cookies, or credentials. */
export async function enrichOffersForNotion(
  offers: JobOffer[],
  onDetailRequest?: (source: JobOffer["source"]) => void,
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
    !/(?:^|\.)(?:indeed\.com|linkedin\.com|glassdoor\.com|inwork\.cz|tip-prace\.cz|hitprace\.cz)$/i.test(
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
    );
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
            "hitprace.cz",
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
          url = fetched.url;
          const { page } = fetched;
          if (fetched.redirected) counts.redirects++;
          if (fetched.secondRedirect) counts.secondRedirect++;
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
