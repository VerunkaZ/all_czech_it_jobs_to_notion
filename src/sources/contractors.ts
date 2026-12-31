import {
  countRequest,
  recordSourceError,
  untilLimit,
} from "../source-work.js";
import { load } from "cheerio";
import { canonicalId } from "../canonical.js";
import { readFullDescription } from "../description.js";
import type { JobOffer } from "../types.js";

const ORIGIN = "https://www.contractors.cz";
const LIST = ORIGIN + "/cz/nabizene-pozice";
const DETAIL = /^\/cz\/nabizene-pozice\/[a-z0-9-]+\/\d+-[a-z0-9-]+\/?$/;
const STATUS = new Set(["Aktuální", "Ihned"]);
type Reader = (url: string) => Promise<string>;
type Candidate = { url: string; title: string };
const clean = (value: string) => value.replace(/\s+/g, " ").trim();

function nativeUrl(href: string): string | null {
  try {
    const u = new URL(href, ORIGIN);
    if (
      u.origin !== ORIGIN ||
      u.username ||
      u.password ||
      !DETAIL.test(u.pathname)
    )
      return null;
    u.search = "";
    u.hash = "";
    return u.href.replace(/\/$/, "");
  } catch {
    return null;
  }
}

export function parseContractorsListing(html: string): {
  jobs: Candidate[];
  next: string | null;
} {
  const $ = load(html);
  if ($("main h1").first().text().trim() !== "Pracovní nabídky")
    throw new Error("Contractors listing contract not recognized");
  const jobs: Candidate[] = [],
    seen = new Set<string>();
  for (const card of $("main .project-intro").toArray()) {
    const root = $(card);
    const title = root.find(".heading-box > h2 > a[href]");
    const status = clean(root.find(".heading-box > .label-status").text());
    const url = nativeUrl(title.attr("href") ?? "");
    if (
      title.length !== 1 ||
      !url ||
      !STATUS.has(status) ||
      seen.has(url) ||
      !clean(title.text())
    )
      continue;
    seen.add(url);
    jobs.push({ url, title: clean(title.text()) });
  }
  const next = $("main nav a[href]")
    .toArray()
    .filter(
      (a) =>
        clean($(a).attr("aria-label") ?? $(a).attr("title") ?? "") ===
        "Přejít na následující stránku",
    );
  // Joomla pagination can expose the same label as visually hidden text.
  const options = next.length
    ? next
    : $("main a[href]")
        .toArray()
        .filter((a) => clean($(a).text()) === "Přejít na následující stránku");
  let nextUrl: string | null = null;
  if (options.length === 1) {
    try {
      const u = new URL($(options[0]).attr("href") ?? "", ORIGIN);
      if (
        u.origin === ORIGIN &&
        u.pathname === "/cz/nabizene-pozice" &&
        /^\?start=(?:6|12|18|24|30|36|42|48|54)$/.test(u.search) &&
        !u.hash
      )
        nextUrl = u.href;
    } catch {
      /* unknown page URL */
    }
  }
  return { jobs, next: nextUrl };
}

export function parseContractorsDetail(
  html: string,
  candidate: Candidate,
): JobOffer | null {
  if (nativeUrl(candidate.url) !== candidate.url) return null;
  const $ = load(html);
  const heading = $('main h1[itemprop="headline"]');
  const header = $("main .info-stripe");
  const body = $("main .article > .contract-inner");
  if (
    heading.length !== 1 ||
    clean(heading.text()) !== candidate.title ||
    header.length !== 1 ||
    body.length !== 1
  )
    return null;
  if (!STATUS.has(clean(header.find(".label-status").text()))) return null;
  const locations = header.find(".info-line .fa-map-marker-alt");
  const location = clean(locations.text());
  if (
    locations.length !== 1 ||
    !location ||
    !body.children("h2").length ||
    body.find("form").length
  )
    return null;
  const salary = clean(header.find(".info-line .fa-coins").text()) || null;
  // The operator identifies itself as the recruitment intermediary, not the anonymous end employer.
  const company = "Contractors (recruitment agency)";
  const content = body.clone();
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
  return {
    id: canonicalId(candidate.url),
    source: "contractors.cz",
    title: candidate.title,
    company,
    location,
    salary,
    url: candidate.url,
    query: "",
    scrapedAt: new Date().toISOString(),
    descriptionText,
  };
}

export async function readContractorsHtml(url: string): Promise<string> {
  const u = new URL(url);
  if (
    u.origin !== ORIGIN ||
    u.username ||
    u.password ||
    u.hash ||
    !(
      (DETAIL.test(u.pathname) && !u.search) ||
      (u.pathname === "/cz/nabizene-pozice" &&
        (!u.search || /^\?start=(?:6|12|18|24|30|36|42|48|54)$/.test(u.search)))
    )
  )
    throw new Error("Unexpected Contractors page");
  countRequest(DETAIL.test(u.pathname) ? "detail" : "listing");
  const res = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    headers: {
      Accept: "text/html",
      "User-Agent": "all-czech-it-jobs-to-notion",
    },
  });
  if (!res.ok) throw new Error("Contractors HTTP " + res.status);
  if (!res.headers.get("content-type")?.includes("text/html") || !res.body)
    throw new Error("Unexpected Contractors response");
  const reader = res.body.getReader(),
    decoder = new TextDecoder();
  let size = 0,
    html = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_000_000) throw Error("Contractors response too large");
      html += decoder.decode(value, { stream: true });
    }
    return html + decoder.decode();
  } finally {
    await reader.cancel();
  }
}

export async function runContractors(
  maxItems: number,
  accepts: (offer: JobOffer) => boolean,
  read: Reader = readContractorsHtml,
): Promise<JobOffer[]> {
  const offers: JobOffer[] = [],
    visited = new Set<string>(),
    seen = new Set<string>();
  const cap = Math.max(0, Math.min(500, maxItems));
  async function readPage(address: string) {
    try {
      return await untilLimit(read(address));
    } catch (error) {
      if (
        !offers.length ||
        !(error instanceof Error) ||
        error.name !== "TimeoutError"
      )
        throw error;
      recordSourceError(error);
      return undefined;
    }
  }
  let url: string | null = LIST,
    checked = 0;
  for (
    let page = 0;
    page < 5 && url && !visited.has(url) && offers.length < cap;
    page++
  ) {
    visited.add(url);
    const html = await readPage(url);
    if (html === undefined) break;
    const listing = parseContractorsListing(html);
    url = listing.next;
    for (const candidate of listing.jobs) {
      if (seen.has(candidate.url)) continue;
      seen.add(candidate.url);
      if (++checked > 40) return offers;
      const detail = await readPage(candidate.url);
      if (detail === undefined) return offers;
      const offer = parseContractorsDetail(detail, candidate);
      if (offer && accepts(offer)) offers.push(offer);
      if (offers.length >= cap) break;
    }
  }
  return offers;
}
