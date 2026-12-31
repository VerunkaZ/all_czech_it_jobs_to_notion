import { load } from "cheerio";
import { descriptionFields } from "./description.js";

const titleKey = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function sameTitle(a: string, b: string): boolean {
  const first = titleKey(a);
  const second = titleKey(b);
  return first.length > 0 && first === second;
}

function asText(
  body: ReturnType<ReturnType<typeof load>>,
  onTruncated?: () => void,
) {
  body
    .find('script, style, noscript, nav, [hidden], [aria-hidden="true"], form')
    .remove();
  body.find("br").replaceWith("\n");
  body.find("li").prepend("• ");
  body.find("p, li, ul, ol, div, h2, h3, h4").append("\n");
  const fields = descriptionFields({
    description_text: body
      .text()
      .replace(/[\t\r ]*\n[\t\r ]*/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  });
  if (fields.descriptionIssue) onTruncated?.();
  return fields.descriptionText;
}

/** Extract a complete description tied to the offer title from a public detail page. */
export function extractPageDescription(
  html: string,
  url: URL,
  title: string,
  onTruncated?: () => void,
  fields?: {
    company: string | null;
    location: string | null;
    source?: string;
  },
): string | null {
  const $ = load(html);
  const structured = new Set<string>();
  const postings: Record<string, unknown>[] = [];

  for (const script of $("script[type]").toArray()) {
    if (
      !/^\s*application\/ld\+json\s*(?:;|$)/i.test($(script).attr("type") ?? "")
    )
      continue;
    try {
      const todo: unknown[] = [JSON.parse($(script).text())];
      for (let count = 0; todo.length && count < 2000; count++) {
        const value = todo.pop();
        if (Array.isArray(value)) {
          for (const entry of value.slice(0, 2000)) todo.push(entry);
          continue;
        }
        if (!value || typeof value !== "object") continue;
        const entry = value as Record<string, unknown>;
        const types = Array.isArray(entry["@type"])
          ? entry["@type"]
          : [entry["@type"]];
        if (
          types.some(
            (type) =>
              typeof type === "string" && /(?:^|\/)JobPosting$/.test(type),
          ) &&
          typeof entry.title === "string" &&
          sameTitle(entry.title, title) &&
          typeof entry.description === "string"
        ) {
          postings.push(entry);
          const fragment = load(entry.description);
          const text = asText(fragment("body"), onTruncated);
          if (text) structured.add(text);
        }
        for (const key of ["@graph", "mainEntity", "itemListElement", "item"]) {
          if (entry[key]) todo.push(entry[key]);
        }
      }
    } catch {
      // Some pages have unrelated or malformed structured data.
    }
  }

  if (structured.size > 1) return null;
  if (
    fields &&
    postings.length === 1 &&
    (fields.source === "jobs.cz" || /(^|\.)jobs\.cz$/i.test(url.hostname))
  ) {
    const posting = postings[0];
    const employer = posting.hiringOrganization as { name?: unknown };
    const places = [posting.jobLocation].flat() as {
      address?: { addressLocality?: unknown };
    }[];
    const city = places[0]?.address?.addressLocality;
    if (places.length === 1 && typeof city === "string" && city.trim())
      fields.location ??= city.trim();
    if (typeof employer?.name === "string" && employer.name.trim())
      fields.company ??= employer.name.trim();
  }
  const [intro] = structured;
  function jobsBody() {
    if (
      !["www.jobs.cz", "jobs.cz"].includes(url.hostname) ||
      !/^\/rpd\/\d+\/$/.test(url.pathname)
    )
      return $();
    const rich = $(".RichContent").filter(
      (_, element) =>
        $(element)
          .prev()
          .find(".JobDescriptionHeading")
          .addBack(".JobDescriptionHeading").length > 0,
    );
    const body =
      rich.length === 0 && $(".JobDescriptionHeading").length > 0
        ? $(".RichContent")
        : rich;
    return body.length === 1 && body.is("div") ? body : $();
  }

  let nestedText: string | null = null;
  const headings = $('h1, [itemprop="title"]');
  const matchingHeading = headings
    .toArray()
    .some((element) => sameTitle($(element).text(), title));
  if (intro && (!matchingHeading || headings.length !== 1)) return intro;
  if (matchingHeading) {
    const marked = $(
      '[itemtype$="/JobPosting"] [itemprop="description"], [itemprop="description"], ' +
        '#job-description, #jobDescriptionText, [id*="job-description"], [class*="job-description"], ' +
        '[data-automation-id="jobPostingDescription"], [data-testid*="description"]',
    );
    // Two selectors can identify a wrapper and its single identical body.
    if (
      marked.length === 2 &&
      $.contains(marked[0], marked[1]) &&
      !marked.closest('[hidden], [aria-hidden="true"], form, nav, noscript')
        .length
    ) {
      const outer = asText(marked.first().clone(), onTruncated);
      const inner = asText(marked.last().clone(), onTruncated);
      if (outer === inner) nestedText = outer;
    }
    if (intro) {
      // Extend only from the same unambiguous detail, including native Jobs.cz markup.
      const body = nestedText
        ? marked.first()
        : marked.length
          ? marked
          : jobsBody();
      if (body.length !== 1) return intro;
      const elements = headings.add(body);
      if (
        elements.closest('[hidden], [aria-hidden="true"], form, nav, noscript')
          .length
      )
        return intro;
      const hidden = elements
        .add(elements.parents())
        .add(elements.find("[style]"))
        .toArray()
        .some((element) =>
          /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(
            $(element).attr("style") ?? "",
          ),
        );
      if (hidden) return intro;
      const full = nestedText ?? asText(body);
      return full?.startsWith(intro) && /^\s/.test(full.slice(intro.length))
        ? full
        : intro;
    }
    if (marked.length === 1) return asText(marked, onTruncated);
  }

  if (
    ["www.cocuma.cz", "cocuma.cz"].includes(url.hostname) &&
    /^\/job\/[^/]+\/\d+\/?$/.test(url.pathname)
  ) {
    const scope = $("#jobDetail .col-lg-8").filter((_, element) => {
      const heading = $(element).children("h1.job-title");
      return heading.length === 1 && sameTitle(heading.text(), title);
    });
    if (scope.length === 1) {
      const lead = scope.children("p.lead");
      const rows = scope.children(".company-profile-row");
      if (lead.length <= 1 && rows.length) {
        const content = $("<div></div>").append(lead.clone(), rows.clone());
        content
          .find(
            'button, a[href^="mailto:"], a[href^="tel:"], [role="button"], .btn',
          )
          .remove();
        return asText(content, onTruncated);
      }
    }
  }

  if (
    ["www.jobstack.it", "jobstack.it"].includes(url.hostname) &&
    /^\/it-job\/[^/]+\/[a-z0-9]+\/?$/i.test(url.pathname)
  ) {
    const scope = $("#jobpost.jobpost-2023");
    const heading = scope.find("h1.jobpost-h1-2023");
    const detailTitle = titleKey(heading.text());
    const listingTitle = titleKey(title);
    if (
      scope.length === 1 &&
      heading.length === 1 &&
      detailTitle.length >= 12 &&
      (listingTitle === detailTitle ||
        listingTitle.startsWith(detailTitle + " "))
    ) {
      if (fields) {
        const company = scope.find(
          '.jobpost-values-2023 a[href^="/company-profile/"]',
        );
        const city = scope
          .find("th")
          .filter((_, node) => $(node).text().trim() === "Místo pracoviště")
          .siblings("td");
        if (company.length === 1 && company.text().trim())
          fields.company ??= company.text().trim();
        if (city.length === 1 && city.text().trim())
          fields.location ??= city.text().trim();
      }
      const intro = scope.find(".jobpost-description-2023 > .wysiwyg-content");
      const requirements = scope.find(".jobpost-2023-requirements");
      const benefits = scope.find(".jobpost-2023-benefits");
      if (
        intro.length === 1 &&
        requirements.length <= 1 &&
        benefits.length <= 1
      ) {
        const content = $("<div></div>").append(
          intro.clone(),
          requirements.clone(),
          benefits.clone(),
        );
        content
          .find(
            'button, a[href^="mailto:"], a[href^="tel:"], [role="button"], .btn',
          )
          .remove();
        return asText(content, onTruncated);
      }
    }
  }

  const body = jobsBody();
  if (body.length) return asText(body, onTruncated);
  return nestedText;
}

/** One explicit external vacancy detail link, in a heading-matched vacancy page.
 * Do not follow generic career, home, application, or ambiguous links. */
export function extractEmployerDetailLink(
  html: string,
  url: URL,
  title: string,
): URL | null {
  const $ = load(html);
  if (
    !$('h1, [itemprop="title"]')
      .toArray()
      .some((e) => sameTitle($(e).text(), title))
  )
    return null;
  const links = new Map<string, URL>();
  $("a[href]").each((_, anchor) => {
    const a = $(anchor);
    const label = titleKey(a.text());
    if (
      !/^(?:detail (?:nabidky|pozice) na webu zamestnavatele|job details on employer website|view job on company website|original job posting)$/.test(
        label,
      )
    )
      return;
    try {
      const target = new URL(a.attr("href")!, url);
      if (
        target.protocol !== "https:" ||
        target.origin === url.origin ||
        target.username ||
        target.password ||
        target.port ||
        target.pathname === "/"
      )
        return;
      links.set(target.href, target);
    } catch {
      /* malformed link */
    }
  });
  return links.size === 1 ? [...links.values()][0] : null;
}
