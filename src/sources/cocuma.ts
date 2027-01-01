import { untilLimit } from "../source-work.js";
import * as cheerio from "cheerio";
import type { JobOffer } from "../types.js";
import { canonicalId } from "../canonical.js";
import { matchesCity } from "../filters.js";
import { fetchText } from "./fetch.js";

/**
 * Parser for https://www.cocuma.cz/jobs/
 *
 * Server-rendered. Each job is an <a class="job-thumbnail"> card with:
 *   - p.job-thumbnail-company : company name
 *   - p.job-thumbnail-title   : job title
 *   - p.job-thumbnail-city    : city (title="Město")
 *   - href                    : /job/... or /s/... (Superjoby) relative link
 *
 * The site is searched by phrase (q) only. The city is not sent to the site:
 * the global Cities input (matchesCity) decides which offers are kept, the same
 * rule every other source uses.
 */
export const COCUMA_URL = "https://www.cocuma.cz/jobs/";
const COCUMA_BASE = "https://www.cocuma.cz";

export function parseCocumaListing(html: string, query: string): JobOffer[] {
  const $ = cheerio.load(html);
  const offers: JobOffer[] = [];

  $("a.job-thumbnail").each((_, el) => {
    const $el = $(el);
    const href = $el.attr("href");
    const title = $el
      .find(".job-thumbnail-title")
      .first()
      .text()
      .replace(/\s+/g, " ")
      .trim();
    if (!title || !href) return;

    const url = new URL(href, COCUMA_BASE).toString();
    const company = $el
      .find(".job-thumbnail-company")
      .first()
      .text()
      .replace(/\s+/g, " ")
      .trim();
    const location = $el
      .find(".job-thumbnail-city")
      .first()
      .text()
      .replace(/\s+/g, " ")
      .trim();

    offers.push({
      id: canonicalId(url),
      title,
      company: company || null,
      location: location || null,
      salary: null,
      url,
      source: "cocuma.cz",
      query,
      scrapedAt: new Date().toISOString(),
    });
  });

  return offers;
}

/**
 * Builds the listing URL for a search phrase and page number.
 * Page 1 uses /jobs/ with the query parameter; later pages use /jobs/page/N/,
 * which is how the site links its own pagination. No city parameter is sent.
 */
export function cocumaListingUrl(query: string, page: number): string {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (page === 1) {
    return `${COCUMA_URL}?${params.toString()}`;
  }
  return `${COCUMA_BASE}/jobs/page/${page}/?${params.toString()}`;
}

/**
 * Reads cocuma listing pages for each query. Pages 1 to maxPages are read per query,
 * and each offer is checked with the shared matchesCity filter before it counts
 * toward the page discovery threshold. The parent filters the entire last page.
 * Duplicates are dropped by URL within each query. Reading stops at an empty page.
 */
export async function runCocuma(
  queries: string[],
  maxPages: number,
  maxItems: number,
  cities: string[],
  queryLimit?: number,
): Promise<JobOffer[]> {
  const all: JobOffer[] = [];
  for (const query of queries) {
    const seenUrls = new Set<string>();
    const perQuery: JobOffer[] = [];
    for (let page = 1; page <= maxPages && perQuery.length < maxItems; page++) {
      const html = await untilLimit(fetchText(cocumaListingUrl(query, page)));
      if (html === undefined) return all.concat(perQuery);
      const offers = parseCocumaListing(html, query);
      if (offers.length === 0) break;
      for (const offer of offers) {
        if (seenUrls.has(offer.url)) continue;
        seenUrls.add(offer.url);
        if (!matchesCity(offer, cities)) continue;
        perQuery.push(offer);
        if (queryLimit && perQuery.length >= queryLimit) break;
      }
    }
    all.push(...perQuery);
  }
  return all;
}
