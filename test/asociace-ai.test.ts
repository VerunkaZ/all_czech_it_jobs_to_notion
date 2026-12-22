import { describe, expect, it, vi } from 'vitest';
import { ASOCIACE_AI_URL, parseAsociaceAiListing, runAsociaceAi } from '../src/sources/asociace-ai.js';

const card = (title: string, href: string, linkText = 'Detail pozice') =>
    `<div class="elementor-widget-wrap"><h4 class="elementor-heading-title">${title}</h4>
        <a class="elementor-button" href="${href}"><span>${linkText}</span></a></div>`;

const listing = (...cards: string[]) => `<main>${cards.join('')}</main>`;

describe('Asociace AI listing', () => {
    it('normalizes the title and records only fields present in the listing', () => {
        expect(
            parseAsociaceAiListing(listing(card('  Data  Engineer ', 'https://example.com/job/1'))),
        ).toMatchObject([
            {
                id: 'https://example.com/job/1',
                title: 'Data Engineer',
                url: 'https://example.com/job/1',
                source: 'asociace.ai',
                location: null,
                company: null,
                salary: null,
            },
        ]);
    });

    it('deduplicates equivalent Jobs.cz links and skips invalid or non-job cards', () => {
        expect(
            parseAsociaceAiListing(
                listing(
                    card('Data Engineer', 'https://jobs.cz/rpd/42/?utm_source=a'),
                    card('Data Engineer', 'https://company.jobs.cz/pd/42'),
                    card('About us', 'https://example.com', 'Více o nás'),
                    card('Unsafe', 'javascript:void(0)'),
                    card('', 'https://example.com/job/2'),
                ),
            ).map((offer) => offer.id),
        ).toEqual(['jobs.cz:42']);
    });

    it('preserves different posting IDs carried in query parameters', () => {
        expect(
            parseAsociaceAiListing(
                listing(
                    card('Data A', 'https://company.jobs.cz/detail-pozice?id=100&rps=1'),
                    card('Data A', 'https://jobs.cz/rpd/100'),
                    card('Data B', 'https://company.jobs.cz/detail-pozice?id=200&rps=1'),
                    card('Data C', 'https://www.accenture.com/cz-en/careers/jobdetails?id=R1&title=C'),
                    card('Data D', 'https://www.accenture.com/cz-en/careers/jobdetails?id=R2&title=D'),
                ),
            ).map((offer) => offer.title),
        ).toEqual(['Data A', 'Data B', 'Data C', 'Data D']);
    });

    it('caps raw results in listing order without applying relevance filters', async () => {
        const fetchHtml = vi.fn(async (_url: string) =>
            listing(
                card('Sales', 'https://example.com/1'),
                card('Data Engineer', 'https://example.com/2'),
                card('Data Analyst', 'https://example.com/3'),
            ),
        );
        const fetchDetail = vi.fn(async (_url: string) => '');
        const results = await runAsociaceAi(fetchHtml, 1, () => true, fetchDetail);
        expect(fetchHtml).toHaveBeenCalledExactlyOnceWith(ASOCIACE_AI_URL);
        expect(fetchDetail).toHaveBeenCalledTimes(3);
        expect(results.map((offer) => offer.title)).toEqual(['Sales']);
    });
});
