import { describe, expect, it, vi } from 'vitest';
import { hitPraceTargets, isHitPraceDataTitle, parseHitPraceListing, runHitPrace } from '../src/sources/hitprace.js';

const card = (id: string, title: string, href = `/prace-detail/offer-${id}/`, extra = '') =>
    `<div class="jobs-item" data-detail-url="${href}">
       <button data-job-id="${id}"></button>
       <h6 class="hp-ds-job__title"><a>${title}</a></h6>${extra}</div>`;

describe('HitPrace data listings', () => {
    it('reads the public card without pulling in badges, contact data or tracking', () => {
        const html = card('GR42', ' Data  Engineer ', '/prace-detail/offer-GR42/?utm_source=x', `
          <div class="hp-ds-job__meta"><a data-click-target="location">Praha</a> ·
          <span class="hp-ds-ico--org">🏢</span> Data Co <span class="job-verified-inline">Ověřeno</span></div>
          <div class="hp-ds-job__pay">80 000 Kč</div>`);
        expect(parseHitPraceListing(html, 'data-engineer')).toMatchObject([{
            id: 'hitprace.cz:GR42', title: 'Data Engineer', company: 'Data Co', location: 'Praha',
            salary: '80 000 Kč', url: 'https://www.hitprace.cz/prace-detail/offer-GR42/',
        }]);
    });

    it('rejects off-site or mismatched links and keeps absent fields null', () => {
        const html = card('A1', 'Data Engineer')
            + card('A2', 'Data Engineer', 'https://example.com/prace-detail/offer-A2/')
            + card('A3', 'Data Engineer', '/prace-detail/offer-WRONG/');
        expect(parseHitPraceListing(html, 'data-engineer')).toMatchObject([
            { id: 'hitprace.cz:A1', company: null, location: null, salary: null },
        ]);
    });

    it('keeps targeted roles and rejects irrelevant full-text search results', () => {
        expect(['Data Engineer', 'AI & Data Analytics Intern', 'Junior BI-analytik', 'Datová analytička']
            .every(isHitPraceDataTitle)).toBe(true);
        expect(['Civil Engineer', 'Procesní analytik', 'Finanční analytik', 'IT Project Manager']
            .some(isHitPraceDataTitle)).toBe(false);
    });

    it('uses only verified city routes and does not fall back for unsupported cities', () => {
        expect(hitPraceTargets([])).toHaveLength(4);
        expect(hitPraceTargets(['Praha', 'Prague'])).toHaveLength(2);
        expect(hitPraceTargets(['Ostrava'])).toEqual([]);
    });

    it('deduplicates across searches and caps after applying both filters', async () => {
        const fetchHtml = vi.fn(async (_url: string) => card('A1', 'Civil Engineer')
            + card('A2', 'Senior Data Engineer') + card('A3', 'Junior BI Analyst'));
        const hits = await runHitPrace(fetchHtml, ['Praha'], 2, (offer) => !offer.title.startsWith('Senior'));
        expect(fetchHtml).toHaveBeenCalledTimes(2);
        expect(hits.map((offer) => offer.id)).toEqual(['hitprace.cz:A3']);
    });
});
