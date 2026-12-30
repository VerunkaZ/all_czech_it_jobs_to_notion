import { countScreening, untilLimit } from "../source-work.js";
import { load } from "cheerio";
import { readFullDescription } from "../description.js";
import type { JobOffer } from "../types.js";
import { readPublicPage, type PublicReader } from "./native-public-read.js";

const ORIGIN = "https://www.itjobs.cz";
const FEED = ORIGIN + "/cz/rss/";
const DETAIL = /^\/cz\/volna-mista-v-it\/(\d{1,12})(?:-[a-z0-9-]+)?\/$/i;
type Candidate = { id: string; title: string; url: string };
const clean = (x: string) => x.replace(/\s+/gu, " ").trim();

function nativeUrl(href: string): URL | null {
  try {
    const u = new URL(href, ORIGIN);
    return u.origin === ORIGIN &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      DETAIL.test(u.pathname)
      ? u
      : null;
  } catch {
    return null;
  }
}
const idOf = (url: URL) => url.pathname.match(DETAIL)?.[1];
export function parseItjobsRss(xml: string): Candidate[] {
  const $ = load(xml, { xml: true });
  if (
    $("rss > channel").length !== 1 ||
    clean($("rss > channel > title").text()).toLowerCase() !== "itjobs.cz"
  )
    throw new Error("Unrecognized ITjobs RSS");
  const seen = new Set<string>(),
    candidates: Candidate[] = [];
  for (const item of $("rss > channel > item").toArray()) {
    const all = $(item),
      url = nativeUrl(clean(all.children("link").text()));
    const guid = clean(all.children("guid").text()),
      title = clean(all.children("title").text());
    if (!url || idOf(url) !== guid || !title || seen.has(guid)) continue;
    seen.add(guid);
    candidates.push({ id: guid, title, url: url.href });
  }
  return candidates;
}

export function parseItjobsDetail(
  html: string,
  candidate: Candidate,
  finalUrl: string,
): JobOffer | null {
  const url = nativeUrl(finalUrl),
    requested = nativeUrl(candidate.url);
  if (
    !url ||
    !requested ||
    idOf(url) !== candidate.id ||
    idOf(requested) !== candidate.id
  )
    return null;
  const $ = load(html);
  const heading = $("h1 > span");
  if (
    heading.length !== 1 ||
    clean(heading.text()) !== candidate.title ||
    clean($("#job-refnum > strong").text()) !== candidate.id
  )
    return null;
  const sections = $(".job-texts").toArray();
  const headings = sections.map((el) => clean($(el).find("h2").text()));
  // A fourth unheaded section carries the application instructions.
  if (
    headings.slice(0, 3).join("|") !== "Popis|Požadavky|Nabídka" ||
    sections.length > 4 ||
    (sections.length === 4 && headings[3] !== "")
  )
    return null;
  if (
    sections.some(
      (el) =>
        !clean($(el).find("p,li").text()) || $(el).find("form").length > 0,
    )
  )
    return null;
  // The operator repeats the same metadata table in responsive layouts. Use only a consistent explicit location.
  const locations = $("table.nostyle tr")
    .toArray()
    .flatMap((el) => {
      const cells = $(el).children("td");
      return cells.length === 2 && clean(cells.first().text()) === "Lokalita"
        ? [clean(cells.last().text())]
        : [];
    })
    .filter(Boolean);
  const unique = [...new Set(locations)];
  if (unique.length !== 1) return null;
  const content = $("<div/>").append(
    $("#kpopis").clone(),
    ...sections.map((el) => $(el).clone()),
  );
  content
    .find(
      'script,style,noscript,nav,[hidden],[aria-hidden=true],form,button,a[href^="mailto:"],a[href^="tel:"]',
    )
    .remove();
  content.find("br").replaceWith("\n");
  content.find("li").prepend("• ");
  content.find("p,h2,h3,h4,li,ul,ol").append("\n");
  const descriptionText = readFullDescription({
    description_text: content
      .text()
      .replace(/\r\n?/g, "\n")
      .replace(/[\t ]+/g, " ")
      .replace(/[\t ]*\n[\t ]*/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  });
  if (!descriptionText) return null;
  return {
    id: "itjobs.cz:" + candidate.id,
    source: "itjobs.cz",
    title: candidate.title,
    company: "ITjobs (recruitment agency)",
    location: unique[0],
    salary: null,
    url: url.href,
    query: "",
    scrapedAt: new Date().toISOString(),
    descriptionText,
  };
}

export const readItjobs: PublicReader = (url) =>
  readPublicPage(
    url,
    (u) => u.href === FEED || !!nativeUrl(u.href),
    url === FEED ? /(?:xml|rss\+xml)/i : /text\/html/i,
    url === FEED ? "listing" : "detail",
    (from, to) =>
      !!nativeUrl(from.href) && !!nativeUrl(to.href) && idOf(from) === idOf(to),
    url !== FEED,
  );

export async function runItjobs(
  maxItems: number,
  accepts: (offer: JobOffer) => boolean,
  read: PublicReader = readItjobs,
  acceptsCandidate?: (candidate: Candidate) => boolean,
): Promise<JobOffer[]> {
  const cap = Math.max(0, Math.min(500, maxItems)),
    offers: JobOffer[] = [];
  if (!cap) return offers;
  const feed = await read(FEED);
  if (feed.url !== FEED) throw new Error("Unexpected ITjobs RSS URL");
  const candidates = parseItjobsRss(feed.body);
  if (candidates.length > 60) countScreening("candidateLimit");
  for (const candidate of candidates.slice(0, 60)) {
    if (
      acceptsCandidate &&
      !acceptsCandidate({ ...candidate, id: "itjobs.cz:" + candidate.id })
    ) {
      countScreening("excludedBeforeDetail");
      continue;
    }
    const page = await untilLimit(read(candidate.url));
    if (!page) break;
    const offer = parseItjobsDetail(page.body, candidate, page.url);
    if (!offer) countScreening("invalidDetail");
    else if (!accepts(offer)) countScreening("excludedAfterDetail");
    else offers.push(offer);
    if (offers.length >= cap) break;
  }
  return offers;
}
