import { describe, expect, it, vi } from 'vitest';
import { DOBRAPRACE_IT_URL, parseDobraPraceListing, runDobraPrace } from '../src/sources/dobraprace.js';

const card = (href: string, title: string, meta = '') =>
    `<div class="jobOffer"><span class="badge">Top</span>
       <a class="joboffer__title" href="${href}">${title}</a>${meta}</div>`;

describe('DobráPráce IT listing', () => {
    it('reads the card fields and strips tracking parameters', () => {
        const html = card(
            '/101-data-engineer.html?utm_source=x#apply',
            ' Data  Engineer ',
            `
          <div class="joboffer__zadavatel">Datová firma</div>
          <div class="joboffer__region"> Praha </div>
          <div class="joboffer__wage-wrap"> 60 000 – 80 000 Kč </div>`,
        );
        expect(parseDobraPraceListing(html)).toMatchObject([
            {
                id: 'dobraprace.cz:101',
                title: 'Data Engineer',
                company: 'Datová firma',
                location: 'Praha',
                salary: '60 000 – 80 000 Kč',
                url: 'https://www.dobraprace.cz/101-data-engineer.html',
            },
        ]);
    });

    it('deduplicates offers by numeric ID and leaves missing metadata null', () => {
        const html =
            card('/101-title.html', 'Data Engineer') +
            card('/101-changed-title.html', 'Data Engineer') +
            card('/102-title.html', 'Data Engineer');
        expect(parseDobraPraceListing(html)).toMatchObject([
            { id: 'dobraprace.cz:101', company: null, location: null, salary: null },
            { id: 'dobraprace.cz:102', company: null, location: null, salary: null },
        ]);
    });

    it('skips non-offer, off-site and malformed links', () => {
        const html =
            card('https://example.com/101-title.html', 'Data') +
            card('https://[', 'Data') +
            card('/informacni-technologie/', 'Data') +
            card('/102-title.html', ' ');
        expect(parseDobraPraceListing(html)).toEqual([]);
    });

    it('caps raw results in listing order without applying relevance filters', async () => {
        const fetchHtml = vi.fn(
            async (_url: string) =>
                card('/100-sales.html', 'Sales') +
                card('/101-engineer.html', 'Data Engineer') +
                card('/102-analyst.html', 'Data Analyst'),
        );
        const offers = await runDobraPrace(fetchHtml, 1, () => true);
        expect(fetchHtml).toHaveBeenCalledExactlyOnceWith(DOBRAPRACE_IT_URL);
        expect(offers.map((offer) => offer.id)).toEqual(['dobraprace.cz:100']);
    });
});
