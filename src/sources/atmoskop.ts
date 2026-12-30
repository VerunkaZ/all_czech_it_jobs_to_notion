import {
  countRequest,
  countScreening,
  untilLimit,
} from "../source-work.js";
import { load } from "cheerio";
import { canonicalId } from "../canonical.js";
import { readFullDescription } from "../description.js";
import { extractPageDescription } from "../page-description.js";
import type { JobOffer } from "../types.js";

const ORIGIN = "https://www.atmoskop.cz";
const LIST = ORIGIN + "/prehled-pracovnich-pozic";
const DETAIL =
  /^\/nabidka-prace\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/?$/i;
type ReadHtml = (url: string) => Promise<string>;

function nativeUrl(href: string): string | null {
  try {
    const url = new URL(href, ORIGIN);
    if (
      url.origin !== ORIGIN ||
      url.username ||
      url.password ||
      !DETAIL.test(url.pathname)
    )
      return null;
    url.search = "";
    url.hash = "";
    return url.href.replace(/\/$/, "");
  } catch {
    return null;
  }
}

/** Only native Atmoskop job details. Corporate homepages and Jobs.cz links are not new native postings. */
export function parseAtmoskopLinks(html: string): string[] {
  const $ = load(html);
  return [
    ...new Set(
      $("a[href]")
        .toArray()
        .map((a) => nativeUrl($(a).attr("href") ?? ""))
        .filter((x): x is string => !!x),
    ),
  ];
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.replace(/\s+/g, " ").trim() || null;
}

type JobLocation = { address?: { addressLocality?: unknown } };
type Posting = Record<string, unknown> & {
  validThrough?: string;
  hiringOrganization?: { name?: unknown };
  jobLocation?: JobLocation | JobLocation[];
};

function jobPostings(html: string): Posting[] {
  const $ = load(html);
  const out: Posting[] = [];
  for (const script of $('script[type="application/ld+json"]').toArray()) {
    try {
      const queue: unknown[] = [JSON.parse($(script).text())];
      for (let count = 0; queue.length && count < 2000; count++) {
        const entry = queue.pop();
        if (Array.isArray(entry)) {
          queue.push(...entry.slice(0, 1000));
          continue;
        }
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Posting;
        if ([rec["@type"]].flat().includes("JobPosting")) out.push(rec);
        for (const key of ["@graph", "mainEntity", "itemListElement", "item"])
          if (rec[key]) queue.push(rec[key]);
      }
    } catch {
      /* unrelated invalid structured data */
    }
  }
  return out;
}

/** Recognize the rendered native detail layout observed on 22 Dec 2026. */
function parseNativeDetail(
  html: string,
  url: string,
  title: string,
): JobOffer | null {
  const $ = load(html);
  const root = $(
    '[class*="jobDescriptionDetail_JobDescriptionDetail__"]',
  ).filter((_, x) => {
    const scope = $(x);
    return (
      scope
        .children()
        .filter((_, child) => $(child).children("h1").length === 1).length ===
        1 && scope.children('[data-cy="job-application-link"]').length >= 1
    );
  });
  if (root.length !== 1) return null;
  const expectedId = new URL(url).pathname.split("/").filter(Boolean).pop();
  const apply = root.children('[data-cy="job-application-link"]');
  const validApply = apply
    .find("a[href]")
    .toArray()
    .some((a) => {
      try {
        const candidate = new URL($(a).attr("href") ?? "", ORIGIN);
        return (
          candidate.origin === ORIGIN &&
          candidate.pathname === "/odpovedet-na-nabidku/" + expectedId
        );
      } catch {
        return false;
      }
    });
  if (!validApply) return null;

  const header = root
    .children()
    .filter((_, child) => $(child).children("h1").length === 1);
  const fields = header
    .find('[class*="__aboutCompanyInfo__"] > span')
    .toArray()
    .map((e) => text($(e).text()));
  const meta = new Map<string, string>();
  const position = root
    .children()
    .filter((_, child) => $(child).children("h2").text().trim() === "O pozici");
  if (position.length !== 1 || position.find("dl").length !== 1) return null;
  for (const term of position.find("dt").toArray()) {
    const key = text($(term).text())?.replace(/:$/, "");
    const value = $(term).siblings("dd");
    if (key && value.length === 1 && text(value.text()))
      meta.set(key, text(value.text())!);
  }
  const company =
    fields[0] ??
    (meta.get("Kdo hledá")?.replace(/\s*\(Zaměstnavatel\)$/i, "") || null);
  const location = meta.get("Místo pracoviště") ?? fields[1] ?? null;
  if (!company || !location) return null;

  // The full posting sits directly after the first apply block; do not capture footer,
  // unrelated recommendations or the application form. The benefits section is separate.
  const body = apply.first().next();
  if (
    body.length !== 1 ||
    !body.is("div.mb-800") ||
    body.find('h1, form, [data-cy="job-application-link"]').length
  )
    return null;
  const benefits = root
    .children()
    .filter((_, e) => $(e).children("h2").text().trim() === "Benefity");
  if (benefits.length > 1) return null;
  const content = $("<div/>").append(body.clone(), benefits.clone());
  content
    .find(
      'script,style,noscript,nav,[hidden],[aria-hidden=true],form,button,a[href^="mailto:"],a[href^="tel:"]',
    )
    .remove();
  content.find("br").replaceWith("\n");
  content.find("li").prepend("• ");
  content.find("div,p,h2,h3,h4,li,ul,ol").append("\n");
  const descriptionText = readFullDescription({
    description_text: content
      .text()
      .replace(/\r\n?/g, "\n")
      .replace(/[\t ]*\n[\t ]*/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  });
  if (!descriptionText) return null;
  const salary = meta.get("Mzda") ?? meta.get("Plat") ?? null;
  return {
    id: canonicalId(url),
    source: "atmoskop.cz",
    title,
    company,
    location,
    salary,
    url,
    query: "",
    scrapedAt: new Date().toISOString(),
    descriptionText,
  };
}

/** Fail closed: no speculative company/location, no expired/ambiguous listing, no preview-only text. */
export function parseAtmoskopDetail(
  html: string,
  url: string,
): JobOffer | null {
  if (nativeUrl(url) !== url) return null;
  const $ = load(html);
  const title = text($("h1").first().text());
  if (!title || $("h1").length !== 1) return null;
  const records = jobPostings(html).filter((p) => text(p.title) === title);
  if (records.length === 0) return parseNativeDetail(html, url, title);
  if (records.length !== 1) return null;
  const job = records[0];
  if (
    job.validThrough &&
    (!Number.isFinite(Date.parse(job.validThrough)) ||
      Date.parse(job.validThrough) < Date.now())
  )
    return null;
  const company = text(job.hiringOrganization?.name);
  const addresses = [job.jobLocation]
    .flat()
    .map((x) => text(x?.address?.addressLocality))
    .filter(Boolean);
  const location = addresses.length
    ? [...new Set(addresses)].join(", ")
    : job.jobLocationType === "TELECOMMUTE"
      ? "Remote"
      : null;
  const descriptionText = extractPageDescription(html, new URL(url), title);
  if (!company || !location || !descriptionText) return null;
  return {
    id: canonicalId(url),
    source: "atmoskop.cz",
    title,
    company,
    location,
    salary: null,
    url,
    query: "",
    scrapedAt: new Date().toISOString(),
    descriptionText,
  };
}

/** Fixed public host. Stop on non-200, redirect, refusal or oversized response. */
export async function readAtmoskopHtml(url: string): Promise<string> {
  const parsed = new URL(url);
  if (
    parsed.origin !== ORIGIN ||
    parsed.username ||
    parsed.password ||
    !(
      DETAIL.test(parsed.pathname) ||
      /^\/prehled-pracovnich-pozic(?:\/[2-5])?$/.test(parsed.pathname)
    )
  )
    throw new Error("Unexpected Atmoskop URL");
  countRequest(DETAIL.test(parsed.pathname) ? "detail" : "listing");
  const res = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    headers: {
      Accept: "text/html",
      "User-Agent": "all-czech-it-jobs-to-notion",
    },
  });
  if (!res.ok) throw new Error("Atmoskop HTTP " + res.status);
  if (!res.headers.get("content-type")?.includes("text/html") || !res.body)
    throw new Error("Unexpected Atmoskop response");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let size = 0,
    html = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_000_000) throw new Error("Atmoskop response too large");
      html += decoder.decode(value, { stream: true });
    }
    return html + decoder.decode();
  } finally {
    await reader.cancel();
  }
}

export async function runAtmoskop(
  maxItems: number,
  accepts: (offer: JobOffer) => boolean,
  read: ReadHtml = readAtmoskopHtml,
  acceptsCandidate?: (job: Pick<JobOffer, "id" | "url" | "title">) => boolean,
): Promise<JobOffer[]> {
  const offers: JobOffer[] = [],
    seen = new Set<string>();
  const cap = Math.max(0, Math.min(500, maxItems));
  let checked = 0;
  for (let page = 1; page <= 5 && offers.length < cap; page++) {
    const listing = await untilLimit(
      read(page === 1 ? LIST : LIST + "/" + page),
    );
    if (listing === undefined) break;
    const links = parseAtmoskopLinks(listing);
    if (!links.length) {
      if (page === 1)
        throw new Error("Atmoskop listing contract not recognized");
      break;
    }
    const $ = load(listing);
    const titles = new Map<string, Set<string>>();
    $('a[data-cy="job-opportunity-title"][href]').each((_, node) => {
      const url = nativeUrl($(node).attr("href") ?? "");
      const title = text($(node).text());
      if (!url || !title) return;
      const names = titles.get(url) ?? new Set<string>();
      names.add(title);
      titles.set(url, names);
    });
    for (const url of links) {
      if (seen.has(url)) continue;
      seen.add(url);
      const names = titles.get(url);
      const title = names?.size === 1 ? [...names][0] : undefined;
      if (
        title &&
        !/(?:\.\.\.|…)$/u.test(title) &&
        acceptsCandidate &&
        !acceptsCandidate({ id: canonicalId(url), title, url })
      ) {
        countScreening("excludedBeforeDetail");
        continue;
      }
      // Bound detail calls even when the scope or extraction rejects every candidate.
      if (++checked > 40) {
        countScreening("candidateLimit");
        return offers;
      }
      const html = await untilLimit(read(url));
      if (html === undefined) return offers;
      const offer = parseAtmoskopDetail(html, url);
      if (!offer) countScreening("invalidDetail");
      else if (!accepts(offer)) countScreening("excludedAfterDetail");
      else offers.push(offer);
      if (offers.length >= cap) break;
    }
  }
  return offers;
}
