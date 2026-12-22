import { describe, expect, it, vi } from 'vitest';
import { JENPRACE_IT_URL, parseJenPraceListing, runJenPrace } from '../src/sources/jenprace.js';

const card = (href: string, title: string, meta = '') =>
    `<article data-cy="offer-slug-sample">
       <h2><a data-cy="offer-link-label" href="${href}">
         <span class="offer-link">${title}</span> <span class="badge">Nutně vás hledají</span>
       </a></h2>${meta}</article>`;

describe('JenPráce IT listing', () => {
    it('uses the offer title without the badge and reads explicitly displayed fields', () => {
        const html = card(
            '/nabidka/ab1234/data-engineer?utm_source=x#apply',
            ' Data  Engineer ',
            `
          <span data-cy="offer-ownership-company">Datová firma <span class="separator">|</span></span>
          <span data-cy="offer-locality"> Praha </span>
          <li data-cy="offer-label-reward"> 60 000 – 80 000 Kč </li>`,
        );
        expect(parseJenPraceListing(html)).toMatchObject([
            {
                id: 'jenprace.cz:ab1234',
                title: 'Data Engineer',
                company: 'Datová firma',
                location: 'Praha',
                salary: '60 000 – 80 000 Kč',
                url: 'https://www.jenprace.cz/nabidka/ab1234/data-engineer',
            },
        ]);
    });

    it('keeps missing fields null and groups URL variants by offer code', () => {
        const html =
            card('/nabidka/ab1234/old-slug', 'Data Engineer') +
            card('/nabidka/ab1234/new-slug', 'Data Engineer') +
            card('/nabidka/cd5678/new-slug', 'Data Engineer');
        expect(parseJenPraceListing(html)).toMatchObject([
            { id: 'jenprace.cz:ab1234', company: null, location: null, salary: null },
            { id: 'jenprace.cz:cd5678', company: null, location: null, salary: null },
        ]);
    });

    it('ignores off-site links, malformed URLs and empty titles', () => {
        const html =
            card('https://example.com/nabidka/ab1234/x', 'Data') +
            card('https://[', 'Data') +
            card('/nabidky/informatika', 'Data') +
            card('/nabidka/cd5678/x', ' ');
        expect(parseJenPraceListing(html)).toEqual([]);
    });

    it('caps raw results in listing order without applying relevance filters', async () => {
        const fetchHtml = vi.fn(
            async (_url: string) =>
                card('/nabidka/xy1234/sales', 'Sales') +
                card('/nabidka/ab1234/engineer', 'Data Engineer') +
                card('/nabidka/cd5678/analyst', 'Data Analyst'),
        );
        const offers = await runJenPrace(fetchHtml, 1, () => true);
        expect(fetchHtml).toHaveBeenCalledExactlyOnceWith(JENPRACE_IT_URL);
        expect(offers.map((offer) => offer.id)).toEqual(['jenprace.cz:xy1234']);
    });
});
