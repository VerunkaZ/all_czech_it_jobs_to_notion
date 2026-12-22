import { load } from 'cheerio';
import { readDescription, readFullDescription } from './description.js';

const titleKey = (text: string) =>
    text
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

function sameTitle(a: string, b: string): boolean {
    const first = titleKey(a);
    const second = titleKey(b);
    return first.length > 0 && first === second;
}

function asText(body: ReturnType<ReturnType<typeof load>>, includePartial = false) {
    body.find('script, style, noscript, nav, [hidden], [aria-hidden="true"], form').remove();
    body.find('br').replaceWith('\n');
    body.find('li').prepend('• ');
    body.find('p, li, ul, ol, div, h2, h3, h4').append('\n');
    const raw = {
        description_text: body
            .text()
            .replace(/[\t\r ]*\n[\t\r ]*/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim(),
    };
    return includePartial ? (readDescription(raw, true).descriptionText ?? null) : readFullDescription(raw);
}

/** Extract a complete description tied to the offer title from a public detail page. */
export function extractPageDescription(
    html: string,
    url: URL,
    title: string,
    includePartial = false,
): string | null {
    const $ = load(html);
    const structured = new Map<string, boolean>();

    for (const script of $('script[type="application/ld+json"]').toArray()) {
        try {
            const todo: unknown[] = [JSON.parse($(script).text())];
            for (let count = 0; todo.length && count < 2000; count++) {
                const value = todo.pop();
                if (Array.isArray(value)) {
                    for (const entry of value.slice(0, 2000)) todo.push(entry);
                    continue;
                }
                if (!value || typeof value !== 'object') continue;
                const entry = value as Record<string, unknown>;
                const types = Array.isArray(entry['@type']) ? entry['@type'] : [entry['@type']];
                if (
                    types.some((type) => typeof type === 'string' && /(?:^|\/)JobPosting$/.test(type)) &&
                    typeof entry.title === 'string' &&
                    sameTitle(entry.title, title) &&
                    typeof entry.description === 'string'
                ) {
                    const fragment = load(entry.description);
                    const text = asText(fragment('body'), true);
                    if (text) {
                        const complete =
                            readDescription({ ...entry, description_text: text }, true).descriptionState ===
                            'complete';
                        // Conflicting flags must not promote a known preview.
                        structured.set(text, (structured.get(text) ?? true) && complete);
                    }
                }
                for (const key of ['@graph', 'mainEntity', 'itemListElement', 'item']) {
                    if (entry[key]) todo.push(entry[key]);
                }
            }
        } catch {
            // Some pages have unrelated or malformed structured data.
        }
    }

    if (structured.size === 1) {
        const [text, complete] = [...structured][0];
        return complete || includePartial ? text : null;
    }
    if (structured.size > 1) return null;

    const matchingHeading = $('h1, [itemprop="title"]')
        .toArray()
        .some((element) => sameTitle($(element).text(), title));
    if (matchingHeading) {
        const marked = $(
            '[itemtype$="/JobPosting"] [itemprop="description"], [itemprop="description"], ' +
                '#job-description, #jobDescriptionText, [id*="job-description"], [class*="job-description"], ' +
                '[data-automation-id="jobPostingDescription"], [data-testid*="description"]',
        );
        if (marked.length === 1) return asText(marked, includePartial);
    }

    if (
        ['www.cocuma.cz', 'cocuma.cz'].includes(url.hostname) &&
        /^\/job\/[^/]+\/\d+\/?$/.test(url.pathname)
    ) {
        const scope = $('#jobDetail .col-lg-8').filter((_, element) => {
            const heading = $(element).children('h1.job-title');
            return heading.length === 1 && sameTitle(heading.text(), title);
        });
        if (scope.length === 1) {
            const lead = scope.children('p.lead');
            const rows = scope.children('.company-profile-row');
            if (lead.length <= 1 && rows.length) {
                const content = $('<div></div>').append(lead.clone(), rows.clone());
                content.find('button, a[href^="mailto:"], a[href^="tel:"], [role="button"], .btn').remove();
                return asText(content, includePartial);
            }
        }
    }

    if (
        ['www.jobstack.it', 'jobstack.it'].includes(url.hostname) &&
        /^\/it-job\/[^/]+\/[a-z0-9]+\/?$/i.test(url.pathname)
    ) {
        const scope = $('#jobpost.jobpost-2023');
        const heading = scope.find('h1.jobpost-h1-2023');
        const detailTitle = titleKey(heading.text());
        const listingTitle = titleKey(title);
        if (
            scope.length === 1 &&
            heading.length === 1 &&
            detailTitle.length >= 12 &&
            (listingTitle === detailTitle || listingTitle.startsWith(detailTitle + ' '))
        ) {
            const intro = scope.find('.jobpost-description-2023 > .wysiwyg-content');
            const requirements = scope.find('.jobpost-2023-requirements');
            const benefits = scope.find('.jobpost-2023-benefits');
            if (intro.length === 1 && requirements.length <= 1 && benefits.length <= 1) {
                const content = $('<div></div>').append(
                    intro.clone(),
                    requirements.clone(),
                    benefits.clone(),
                );
                content.find('button, a[href^="mailto:"], a[href^="tel:"], [role="button"], .btn').remove();
                return asText(content, includePartial);
            }
        }
    }

    if (['www.jobs.cz', 'jobs.cz'].includes(url.hostname) && /^\/rpd\/\d+\/$/.test(url.pathname)) {
        const rich = $('.RichContent').filter(
            (_, element) =>
                $(element).prev().find('.JobDescriptionHeading').addBack('.JobDescriptionHeading').length > 0,
        );
        const body = rich.length === 0 && $('.JobDescriptionHeading').length > 0 ? $('.RichContent') : rich;
        if (body.length === 1 && body.is('div')) return asText(body, includePartial);
    }

    return null;
}

/** One explicit external vacancy detail link, in a heading-matched vacancy page.
 * Do not follow generic career, home, application, or ambiguous links. */
export function extractEmployerDetailLink(html: string, url: URL, title: string): URL | null {
    const $ = load(html);
    if (
        !$('h1, [itemprop="title"]')
            .toArray()
            .some((e) => sameTitle($(e).text(), title))
    )
        return null;
    const links = new Map<string, URL>();
    $('a[href]').each((_, anchor) => {
        const a = $(anchor);
        const label = titleKey(a.text());
        if (
            !/^(?:detail (?:nabidky|pozice) na webu zamestnavatele|job details on employer website|view job on company website|original job posting)$/.test(
                label,
            )
        )
            return;
        try {
            const target = new URL(a.attr('href')!, url);
            if (
                target.protocol !== 'https:' ||
                target.origin === url.origin ||
                target.username ||
                target.password ||
                target.port ||
                target.pathname === '/'
            )
                return;
            links.set(target.href, target);
        } catch {
            /* malformed link */
        }
    });
    return links.size === 1 ? [...links.values()][0] : null;
}
