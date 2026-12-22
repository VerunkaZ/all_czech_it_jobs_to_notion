import type { Discovery } from '../discovery.js';
import * as cheerio from 'cheerio';
import { log } from 'apify';
import type { JobOffer } from '../types.js';
import { canonicalId } from '../canonical.js';
import { fetchText } from './fetch.js';

/**
 * Parser for jobstack.it (IT jobs board).
 *
 * Server-rendered category pages such as https://www.jobstack.it/it-jobs/python-developer.
 * Each search term is mapped to one category slug. Each offer is a link to
 * /it-job/<category>/<id>. The link text holds title, tags, company, location and
 * salary together, so only the title is taken from it. The company logo's alt text gives the company, and the text between it and the salary gives the location. Cards without a logo keep company and location null.
 *
 * Pages are read with ?page=N, up to MAX_PAGES_PER_CATEGORY per search term.
 */
export const JOBSTACK_CATEGORY_BY_QUERY: Record<string, string> = {
    'data engineer': 'specialista-data-bi-dwh-bigdata',
    'data analyst': 'analytik',
    'bi developer': 'specialista-data-bi-dwh-bigdata',
    'machine learning': 'specialista-data-bi-dwh-bigdata',
    python: 'python-developer',
};
const JOBSTACK_BASE = 'https://www.jobstack.it';
const MAX_PAGES_PER_CATEGORY = 2;

const SALARY_RE = /(až\s+[\d\s]+Kč\s*\/\s*měsíc|[\d\s]+Kč\s*\/\s*měsíc|Navrhni si mzdu)/i;

const clean = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

export function parseJobstackListing(html: string, query: string): JobOffer[] {
    const $ = cheerio.load(html);
    const offers: JobOffer[] = [];

    $('a[href*="/it-job/"]').each((_, el) => {
        const href = $(el).attr('href');
        const linkText = clean($(el).text());
        const title = linkText.split(' ').slice(0, 12).join(' ');
        if (!href || !title) return;

        const salaryMatch = linkText.match(SALARY_RE);
        const salary = salaryMatch && salaryMatch.index !== undefined ? salaryMatch[0] : null;
        const beforeSalary =
            salaryMatch && salaryMatch.index !== undefined
                ? linkText.slice(0, salaryMatch.index).trim()
                : linkText;

        // The logo alt text is the company only when it appears after the title.
        // Some cards use the title as alt text, which starts the link text and is rejected here.
        const alt = clean($(el).find('img').first().attr('alt'));
        const logoIsCompany = alt !== '' && !linkText.startsWith(alt) && beforeSalary.includes(alt);
        const company = logoIsCompany ? alt : null;
        const location = logoIsCompany
            ? clean(beforeSalary.slice(beforeSalary.indexOf(alt) + alt.length)) || null
            : null;

        const url = new URL(href, JOBSTACK_BASE).toString();
        offers.push({
            id: canonicalId(url),
            title,
            company,
            location,
            salary,
            url,
            source: 'jobstack.it',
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
export async function runJobstack(queries: string[]): Promise<Discovery> {
    const all: JobOffer[] = [];
    let requests = 0,
        failed = false,
        capped = false;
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

        for (let page = 1; page <= MAX_PAGES_PER_CATEGORY; page++) {
            const url = `${JOBSTACK_BASE}/it-jobs/${category}${page > 1 ? `?page=${page}` : ''}`;
            let html: string;
            try {
                requests++;
                html = await fetchText(url);
            } catch {
                failed = true;
                break;
            }
            const pageOffers = parseJobstackListing(html, query);
            if (pageOffers.length === 0) break;
            all.push(...pageOffers);
            if (page === MAX_PAGES_PER_CATEGORY) capped = true;
        }
    }
    const discovery = !requests
        ? 'no_queries'
        : failed
          ? all.length
              ? 'partial_error'
              : 'failed'
          : capped
            ? 'budget_exhausted'
            : all.length
              ? 'complete'
              : 'unrecognized';
    return { offers: all, requests, discovery };
}
