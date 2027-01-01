import * as cheerio from "cheerio";
import { log } from "apify";
import type { JobOffer } from "../types.js";
import { canonicalId } from "../canonical.js";
import { CollectionStopped, recordSourceError } from "../source-work.js";
import { fetchText } from "./fetch.js";

/**
 * Parser for jobstack.it (IT jobs board).
 *
 * Server-rendered category pages such as https://www.jobstack.it/it-jobs/python-developer.
 * Each search term is mapped to one category slug. Each offer is a link to
 * /it-job/<category>/<id>. The link text holds title, tags, company, location and
 * salary together. Read explicit locality fields first. On cards without a logo,
 * the legal suffix can separate the employer from the workplace before the salary.
 *
 * Pages are read with ?page=N, up to MAX_PAGES_PER_CATEGORY per search term.
 */
export const JOBSTACK_CATEGORY_BY_QUERY: Record<string, string> = {
  "data engineer": "specialista-data-bi-dwh-bigdata",
  "data analyst": "analytik",
  "bi developer": "specialista-data-bi-dwh-bigdata",
  "machine learning": "specialista-data-bi-dwh-bigdata",
  python: "python-developer",
};
const JOBSTACK_BASE = "https://www.jobstack.it";
const MAX_PAGES_PER_CATEGORY = 2;

const COMPANY_SUFFIX = /\b(?:s\.\s*r\.\s*o\.|a\.\s*s\.)$/i;
const SALARY_RE =
  /(až\s+[\d\s]+Kč\s*\/\s*měsíc|[\d\s]+Kč\s*\/\s*měsíc|Navrhni si mzdu)/i;

const clean = (s: string | undefined): string =>
  (s ?? "").replace(/\s+/g, " ").trim();

export function parseJobstackListing(html: string, query: string): JobOffer[] {
  const $ = cheerio.load(html);
  const offers: JobOffer[] = [];

  $('a[href*="/it-job/"]').each((_, el) => {
    const href = $(el).attr("href");
    const linkText = clean($(el).text());
    const wrapper = $(el).closest('article, li, [itemtype$="JobPosting"]');
    const scope =
      wrapper.find('a[href*="/it-job/"]').length === 1 ? wrapper : $(el);
    const heading = scope.find('[itemprop="title"], h2, h3').first();
    const title =
      clean(heading.text()) || linkText.split(" ").slice(0, 12).join(" ");
    if (!href || !title) return;

    // Adjacent elements need a boundary even when the HTML contains no whitespace.
    const card = $(el).clone();
    card.find("span, div, p, strong, br").after(" ");
    const fields = clean(card.text());
    const salaryMatch = fields.match(SALARY_RE);
    const salary =
      salaryMatch && salaryMatch.index !== undefined ? salaryMatch[0] : null;
    const beforeSalary =
      salaryMatch && salaryMatch.index !== undefined
        ? fields.slice(0, salaryMatch.index).trim()
        : fields;

    // The logo alt text is the company only when it appears after the title.
    // Some cards use the title as alt text, which starts the link text and is rejected here.
    const alt = clean($(el).find("img").first().attr("alt"));
    const logoIsCompany =
      alt !== "" && !linkText.startsWith(alt) && beforeSalary.includes(alt);
    const employers = $(el)
      .find("span, div, p, strong")
      .toArray()
      .map((node) => clean($(node).text()))
      .filter(
        (name) => COMPANY_SUFFIX.test(name) && beforeSalary.includes(name),
      );
    const organization = scope.find('[itemprop="hiringOrganization"]');
    const name = organization.find('[itemprop="name"]').first();
    const employer =
      organization.length === 1
        ? clean(name.attr("content") || name.text() || organization.text())
        : "";
    const company =
      employer ||
      (logoIsCompany ? alt : employers.length === 1 ? employers[0] : null);
    const locality = scope.find('[itemprop="addressLocality"]');
    let location =
      locality.length === 1
        ? clean(locality.attr("content") || locality.text())
        : "";
    if (!location && company && beforeSalary.includes(company))
      location = clean(
        beforeSalary.slice(beforeSalary.lastIndexOf(company) + company.length),
      );
    if (!location && !company && salary) {
      const suffix = beforeSalary.match(
        /\b(?:s\.\s*r\.\s*o\.|a\.\s*s\.)\s+(.+)$/i,
      );
      location = suffix?.[1] ?? "";
    }
    if (/^(?:hybrid(?: remote)?|remote hybrid)$/i.test(location)) location = "";

    const url = new URL(href, JOBSTACK_BASE).toString();
    offers.push({
      id: canonicalId(url),
      title,
      company,
      location: location || null,
      salary,
      url,
      source: "jobstack.it",
      query,
      scrapedAt: new Date().toISOString(),
    });
  });

  return offers;
}

/**
 * Reads each category once per run. The first search term that maps to a category
 * labels its offers. Later terms that map to the same category are skipped and logged,
 * because they would only repeat the same offers. Terms with no mapping are logged as skipped too.
 */
export async function runJobstack(
  queries: string[],
  queryLimit?: number,
): Promise<JobOffer[]> {
  const all: JobOffer[] = [];
  const seen = new Set<string>();
  let successfulPages = 0;
  let firstError: unknown;
  const labelByCategory = new Map<string, string>();

  for (const query of queries) {
    const key = query.toLowerCase().trim();
    const category = JOBSTACK_CATEGORY_BY_QUERY[key];
    if (!category) {
      log.info(`jobstack.it: no category for "${query}", skipped.`);
      continue;
    }
    if (labelByCategory.has(category)) {
      log.info(
        `jobstack.it: "${query}" shares category ${category} with "${labelByCategory.get(category)}", skipped.`,
      );
      continue;
    }
    labelByCategory.set(category, query);

    const categoryOffers: JobOffer[] = [];
    for (let page = 1; page <= MAX_PAGES_PER_CATEGORY; page++) {
      const url = `${JOBSTACK_BASE}/it-jobs/${category}${page > 1 ? `?page=${page}` : ""}`;
      let html: string;
      try {
        html = await fetchText(url);
        successfulPages++;
      } catch (error) {
        if (error instanceof CollectionStopped) break;
        firstError ??= error;
        recordSourceError(error);
        break;
      }
      const pageOffers = parseJobstackListing(html, query);
      if (pageOffers.length === 0) break;
      categoryOffers.push(...pageOffers);
      if (queryLimit && categoryOffers.length >= queryLimit) break;
    }

    for (const offer of categoryOffers.slice(0, queryLimit)) {
      if (seen.has(offer.url)) continue;
      seen.add(offer.url);
      all.push(offer);
    }
  }

  if (!successfulPages && firstError) throw firstError;
  return all;
}
