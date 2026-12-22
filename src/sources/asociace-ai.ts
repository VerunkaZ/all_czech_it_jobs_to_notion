import { extractPageDescription } from '../page-description.js';
import { load } from 'cheerio';
import { canonicalId } from '../canonical.js';
import type { JobOffer } from '../types.js';

export const ASOCIACE_AI_URL = 'https://asociace.ai/prace/';

const clean = (text: string): string => text.replace(/\s+/g, ' ').trim();

function associationPostingId(url: URL): string {
    const id = url.searchParams.get('id');
    if (
        id &&
        (url.hostname === 'jobs.cz' || url.hostname.endsWith('.jobs.cz')) &&
        url.pathname === '/detail-pozice' &&
        /^\d+$/.test(id)
    ) {
        return `jobs.cz:${id}`;
    }
    if (
        id &&
        (url.hostname === 'accenture.com' || url.hostname.endsWith('.accenture.com')) &&
        url.pathname.endsWith('/careers/jobdetails')
    ) {
        return `${url.origin}${url.pathname}?id=${encodeURIComponent(id)}`;
    }
    return canonicalId(url.href);
}

export function parseAsociaceAiListing(html: string): JobOffer[] {
    const $ = load(html);
    const offers = new Map<string, JobOffer>();
    const scrapedAt = new Date().toISOString();

    $('main .elementor-widget-wrap').each((_, element) => {
        const card = $(element);
        const title = clean(card.find('.elementor-heading-title').first().text());
        const href = card
            .find('a.elementor-button[href]')
            .filter((_, link) => clean($(link).text()).toLocaleLowerCase('cs-CZ') === 'detail pozice')
            .first()
            .attr('href');
        if (!title || !href) return;

        let destination: URL;
        try {
            destination = new URL(href, ASOCIACE_AI_URL);
        } catch {
            return;
        }
        if (
            !['https:', 'http:'].includes(destination.protocol) ||
            destination.username ||
            destination.password
        )
            return;

        const url = destination.href;
        const id = associationPostingId(destination);
        if (!offers.has(id)) {
            offers.set(id, {
                id,
                source: 'asociace.ai',
                title,
                url,
                company: null,
                location: null,
                salary: null,
                query: '',
                scrapedAt,
            });
        }
    });
    return [...offers.values()];
}

const DETAIL_HOSTS = new Set([
    'jobs.tipsport.cz',
    'csas.jobs.cz',
    'nnpojistovna.jobs.cz',
    'www.cocuma.cz',
    'www.accenture.com',
    'accenture.wd103.myworkdayjobs.com',
    'maidata.ai',
    'www.startupjobs.cz',
    'www.contractors.cz',
]);

const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const values = (value: unknown): unknown[] => (Array.isArray(value) ? value : value == null ? [] : [value]);
const field = (value: unknown): string | null =>
    typeof value === 'string' ? clean(value).slice(0, 180) || null : null;
const titleKey = (value: string): string =>
    value
        .normalize('NFD')
        .toLowerCase()
        .replace(/\p{M}/gu, '')
        .replace(/\((?:all genders|all humans|m\/f\/d)\)/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

// Read labeled employers or an explicitly verified self-introduction, never the domain alone.
function explicitCompany($: ReturnType<typeof load>, detailUrl: string): string | null {
    const candidates = new Map<string, string>();
    const add = (value: string): void => {
        const name = clean(value);
        if (
            name.length < 2 ||
            name.length > 100 ||
            !/\p{L}/u.test(name) ||
            /https?:|@|[!?]|(?:jobs\.cz|cooljobs|asociace\s*ai|job board)/iu.test(name) ||
            /^(?:nezveřejněno|neuvedeno|anonymní|klient|confidential|undisclosed|not disclosed|n\/a)$/iu.test(
                name,
            )
        )
            return;
        candidates.set(name.toLowerCase(), name);
    };
    const roots = $('main, article, [role="main"]');
    roots.find('p, li, dd, dt, td, th, .field > label').each((_, element) => {
        const node = $(element);
        const txt = clean(node.text());
        const labeled = txt.match(
            /^(?:zaměstnavatel|firma|společnost|hiring company|employer|company)\s*:\s*(.+)$/iu,
        );
        if (labeled?.[1]) add(labeled[1]);
        if (
            /^(?:zaměstnavatel|firma|společnost|hiring company|employer|company)\s*:?$/iu.test(txt) &&
            /^(?:dt|th|label)$/i.test(element.tagName)
        )
            add(node.next('dd, td, div').text());
    });
    try {
        const target = new URL(detailUrl);
        if (
            target.origin === 'https://www.accenture.com' &&
            target.pathname.endsWith('/careers/jobdetails')
        ) {
            // Confirm the employer from the posting's own text, not from its host or footer.
            if (
                $('p')
                    .toArray()
                    .some((p) =>
                        /^(?:jsme|we are)\s+(?:the\s+)?accenture\s+ai\s*(?:&|and|a)\s*data\s+practice\b/iu.test(
                            clean($(p).text()),
                        ),
                    )
            )
                add('Accenture');
        }
    } catch {
        /* No verified employer-site fallback. */
    }
    return candidates.size === 1 ? ([...candidates.values()][0] ?? null) : null;
}

export function readAssociationJobDetail(
    html: string,
    title: string,
    detailUrl = '',
): Pick<JobOffer, 'company' | 'location'> {
    const $ = load(html);
    const found: Array<{ company: string | null; location: string | null }> = [];
    function visit(value: unknown, depth = 0): void {
        if (depth > 5) return;
        if (Array.isArray(value)) {
            value.forEach((v) => visit(v, depth + 1));
            return;
        }
        const node = record(value);
        if (values(node['@type']).some((s) => typeof s === 'string' && /(?:^|\/)JobPosting$/.test(s))) {
            const jobTitle = field(node.title ?? node.name);
            if (jobTitle && titleKey(jobTitle) === titleKey(title)) {
                const names = values(node.hiringOrganization)
                    .map((o) => field(record(o).name))
                    .filter(Boolean);
                const cities = values(node.jobLocation)
                    .map((v) => field(record(record(v).address).addressLocality))
                    .filter(Boolean);
                found.push({
                    company: [...new Set(names)].length === 1 ? (names[0] ?? null) : null,
                    location: [...new Set(cities)].join(', ') || null,
                });
            }
        }
        visit(node['@graph'], depth + 1);
    }
    $('script[type="application/ld+json"]').each((_, script) => {
        try {
            visit(JSON.parse($(script).text()) as unknown);
        } catch {
            /* malformed metadata */
        }
    });
    const consistent = (key: 'company' | 'location'): string | null => {
        const observed = [...new Set(found.map((x) => x[key]).filter((v): v is string => !!v))];
        return observed.length === 1 ? (observed[0] ?? null) : null;
    };
    const names = new Set(found.map((x) => x.company).filter(Boolean));
    const exactHeading =
        $('h1')
            .toArray()
            .filter((h) => titleKey($(h).text()) === titleKey(title)).length === 1;
    const textual =
        names.size === 0 && (found.length > 0 || exactHeading) ? explicitCompany($, detailUrl) : null;
    return { company: consistent('company') ?? textual, location: consistent('location') };
}

async function getDetail(url: string): Promise<string> {
    const target = new URL(url);
    if (
        target.protocol !== 'https:' ||
        target.port ||
        target.username ||
        target.password ||
        !DETAIL_HOSTS.has(target.hostname)
    )
        return '';
    const response = await fetch(target, {
        redirect: 'error',
        signal: AbortSignal.timeout(4500),
        headers: { Accept: 'text/html' },
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('html') || !response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let body = '',
        bytes = 0;
    try {
        for (;;) {
            const chunk = await reader.read();
            if (chunk.done) return body + decoder.decode();
            bytes += chunk.value.byteLength;
            if (bytes > 1_500_000) return '';
            body += decoder.decode(chunk.value, { stream: true });
        }
    } finally {
        await reader.cancel().catch(() => undefined);
    }
}

export async function runAsociaceAi(
    fetchHtml: (url: string) => Promise<string>,
    maxItems: number,
    accepts: (offer: JobOffer) => boolean,
    fetchDetail: (url: string) => Promise<string> = getDetail,
): Promise<JobOffer[]> {
    const offers = parseAsociaceAiListing(await fetchHtml(ASOCIACE_AI_URL));
    // Skip known URLs and unrelated titles before opening details; filter again with the actual location.
    const shortlist = offers.filter(accepts).slice(0, Math.min(24, maxItems + 4));
    const accepted: JobOffer[] = [];
    for (let i = 0; i < shortlist.length && accepted.length < maxItems; i += 4) {
        const group = await Promise.all(
            shortlist.slice(i, i + 4).map(async (offer) => {
                try {
                    const body = await fetchDetail(offer.url);
                    const metadata = readAssociationJobDetail(body, offer.title, offer.url);
                    return {
                        ...offer,
                        company: offer.company ?? metadata.company,
                        location: offer.location ?? metadata.location,
                        descriptionText: extractPageDescription(body, new URL(offer.url), offer.title),
                    };
                } catch {
                    return offer;
                }
            }),
        );
        accepted.push(...group.filter(accepts));
    }
    return accepted.slice(0, maxItems);
}
