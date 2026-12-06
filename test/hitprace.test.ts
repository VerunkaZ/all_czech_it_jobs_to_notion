import { describe, expect, it, vi } from 'vitest';
import { hitPraceTargets, parseHitPraceListing, runHitPrace } from '../src/sources/hitprace.js';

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

    it('uses the configured queries and a nationwide route', () => {
        expect(hitPraceTargets([' data engineer ', 'Data Engineer', 'datový analytik', ''])).toEqual([
            { url: 'https://www.hitprace.cz/profese/data-engineer/', query: 'data engineer' },
            { url: 'https://www.hitprace.cz/profese/datovy-analytik/', query: 'datový analytik' },
        ]);
    });

    it('caps raw offers and preserves titles for the Actor’s shared filter', async () => {
        const fetchHtml = vi.fn(async (_url: string) => card('A1', 'Civil Engineer')
            + card('A2', 'Senior Data Engineer') + card('A3', 'Junior BI Analyst'));
        const hits = await runHitPrace(['data engineer', 'bi analyst'], 2, fetchHtml);
        expect(fetchHtml).toHaveBeenCalledTimes(1);
        expect(hits.map((offer) => offer.id)).toEqual(['hitprace.cz:A1', 'hitprace.cz:A2']);
    });

    it('skips missing profession pages and deduplicates across queries', async () => {
        const fetchHtml = vi.fn(async (url: string) => {
            if (url.includes('/missing/')) throw new Error(`HTTP 404 for ${url}`);
            return card('A1', 'Data Engineer') + (url.includes('/python/') ? card('A2', 'Python Developer') : '');
        });
        const hits = await runHitPrace(['missing', 'data engineer', 'python'], 2, fetchHtml);
        expect(fetchHtml).toHaveBeenCalledTimes(3);
        expect(hits.map((offer) => offer.id)).toEqual(['hitprace.cz:A1', 'hitprace.cz:A2']);
    });
});
