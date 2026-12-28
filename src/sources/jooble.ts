import {
  CollectionStopped,
  countRequest,
  recordPartialCoverage,
  recordSourceError,
} from "../source-work.js";
import type { JobOffer } from "../types.js";

const ENDPOINT = "https://cz.jooble.org/api/";
const clean = (value: unknown): string =>
  typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";

export function parseJoobleResults(value: unknown, query: string): JobOffer[] {
  const jobs = (value as { jobs?: unknown } | null)?.jobs;
  if (!Array.isArray(jobs))
    throw new Error("Jooble: response has no jobs array.");
  const offers = new Map<string, JobOffer>();
  const scrapedAt = new Date().toISOString();
  for (const raw of jobs) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const code =
      typeof row.id === "number" && Number.isSafeInteger(row.id)
        ? String(row.id)
        : clean(row.id);
    const title = clean(row.title);
    const link = clean(row.link);
    if (!/^[1-9]\d*$/u.test(code) || !title || !link) continue;
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      continue;
    }
    if (
      url.protocol !== "https:" ||
      !["cz.jooble.org", "jooble.org", "www.jooble.org"].includes(
        url.hostname,
      ) ||
      url.username ||
      url.password ||
      url.port
    )
      continue;
    const id = `cz.jooble.org:${code}`;
    if (offers.has(id)) continue;
    offers.set(id, {
      id,
      source: "cz.jooble.org",
      title,
      company: clean(row.company) || null,
      location: clean(row.location) || null,
      salary: clean(row.salary) || null,
      url: url.href,
      query,
      scrapedAt,
    });
  }
  return [...offers.values()];
}

export async function runJooble(
  searchQueries: string[],
  apiKey = process.env.JOOBLE_API_KEY,
  request: typeof fetch = fetch,
  cities: string[] = [],
): Promise<JobOffer[]> {
  const key = apiKey?.trim();
  if (!key)
    throw new Error("Jooble: configure the Czech JOOBLE_API_KEY secret first.");
  const queries = [...new Set(searchQueries.map(clean).filter(Boolean))];
  if (!queries.length) return [];
  // The documented API accepts comma-separated terms and a required location.
  // Keep the Czech nationwide pass for remote and unspecified workplaces.
  const query = queries.join(", ");
  const locations = [
    ...new Set([...cities.map(clean).filter(Boolean), "Czech Republic"]),
  ];
  const offers = new Map<string, JobOffer>();
  let completed = 0;
  let firstError: unknown;
  for (const location of locations) {
    try {
      countRequest("listing");
    } catch (error) {
      if (error instanceof CollectionStopped) break;
      throw error;
    }
    let response: Response;
    try {
      response = await request(ENDPOINT + encodeURIComponent(key), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keywords: query, location, page: "1" }),
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      firstError ??= Error("Jooble: request failed.");
      recordSourceError(firstError);
      continue;
    }
    if (!response.ok) {
      const error = Error(`Jooble: HTTP ${response.status}.`);
      firstError ??= error;
      recordSourceError(error);
      // Do not retry or continue on authentication, access or quota refusal.
      if ([401, 403, 429].includes(response.status)) break;
      continue;
    }
    try {
      const value: unknown = await response.json().catch(() => {
        throw new Error("Jooble: invalid JSON response.");
      });
      const rows = parseJoobleResults(value, query);
      completed++;
      const result = value as { jobs: unknown[]; totalCount?: number };
      if (
        result.totalCount === undefined ||
        result.totalCount > result.jobs.length
      )
        recordPartialCoverage("listing_page_only");
      for (const offer of rows)
        if (!offers.has(offer.id)) offers.set(offer.id, offer);
    } catch (error) {
      firstError ??= error;
      recordSourceError(error);
    }
  }
  if (!completed && firstError) throw firstError;
  return [...offers.values()];
}
