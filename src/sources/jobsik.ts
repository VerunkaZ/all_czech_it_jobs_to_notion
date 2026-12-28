import { untilLimit } from "../source-work.js";
import * as cheerio from "cheerio";
import type { JobOffer } from "../types.js";
import { canonicalId } from "../canonical.js";
import { fetchText } from "./fetch.js";

/**
 * Parser for https://www.jobsik.cz/volna-pracovni-mista/it/ (IT category, all pages).
 *
 * Server-rendered. Each offer is a div.job-item with:
 *   h2.job-item__title a          title and /nabidka-<number>/ URL
 *   span.job-item__place          city or district
 *   span.job-item__company        company (may include the address on new lines)
 *   span.job-item__salary         salary text, only when published
 *
 * Pages are read by following ?paginator-page=N until a page has no offers
 * or no link to the next page. Offers are deduplicated by URL across pages.
 */
export const JOBSIK_URL = "https://www.jobsik.cz/volna-pracovni-mista/it/";
const JOBSIK_BASE = "https://www.jobsik.cz";

// Safety guard against a broken pagination loop. Not a result limit.
const MAX_PAGES_GUARD = 100;

const clean = (s: string | undefined): string =>
  (s ?? "").replace(/\s+/g, " ").trim();

export function parseJobsikListing(html: string, query: string): JobOffer[] {
  const $ = cheerio.load(html);
  const offers: JobOffer[] = [];

  $("div.job-item").each((_, el) => {
    const link = $(el).find('h2.job-item__title a[href*="/nabidka-"]').first();
    const href = link.attr("href");
    const title = clean(link.text());
    if (!href || !title) return;

    const url = new URL(href, JOBSIK_BASE).toString();

    // Company can carry the street address on following lines; keep the first line only.
    const companyFirstLine = $(el)
      .find(".job-item__company")
      .text()
      .split("\n")[0];
    const company = clean(companyFirstLine) || null;
    const location = clean($(el).find(".job-item__place").text()) || null;
    const salary = clean($(el).find(".job-item__salary").text()) || null;

    offers.push({
      id: canonicalId(url),
      title,
      company,
      location,
      salary,
      url,
      source: "jobsik.cz",
      query,
      scrapedAt: new Date().toISOString(),
    });
  });

  return offers;
}

/** Returns the URL of the next page if the page links to one, else null. */
export function nextJobsikPageUrl(
  html: string,
  pageNumber: number,
): string | null {
  const $ = cheerio.load(html);
  const wanted = `paginator-page=${pageNumber + 1}`;
  const found = $('a[href*="paginator-page="]')
    .toArray()
    .map((a) => $(a).attr("href") ?? "")
    .find((href) => href.includes(wanted));
  return found ? new URL(found, JOBSIK_BASE).toString() : null;
}

export async function runJobsik(
  maxItems: number,
  accepts: (offer: JobOffer) => boolean = () => true,
): Promise<JobOffer[]> {
  const all: JobOffer[] = [];
  const seen = new Set<string>();
  const accepted = new Set<string>();
  let url: string | null = JOBSIK_URL;
  let page = 1;

  // Continue past raw rows that the shared filters reject.
  while (url && page <= MAX_PAGES_GUARD && accepted.size < maxItems) {
    const html = await untilLimit(fetchText(url));
    if (html === undefined) break;
    const pageOffers = parseJobsikListing(html, "jobsik.cz/it");
    if (pageOffers.length === 0) break;

    for (const offer of pageOffers) {
      if (seen.has(offer.url)) continue;
      seen.add(offer.url);
      all.push(offer);
      if (accepts(offer)) accepted.add(offer.id);
    }

    url = nextJobsikPageUrl(html, page);
    page += 1;
  }

  return all;
}
