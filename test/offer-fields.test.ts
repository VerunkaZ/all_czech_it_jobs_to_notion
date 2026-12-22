import { describe, expect, it } from 'vitest';
import { withDescriptionField } from '../src/offer-fields.js';
import type { JobOffer } from '../src/types.js';

// Synthetic offers only.
const base: JobOffer = {
    id: 'profesia.cz:1',
    source: 'profesia.cz',
    title: 'Data Analyst',
    company: 'Fixture Co',
    location: 'Praha',
    salary: null,
    url: 'https://www.profesia.cz/praca/1/',
    query: 'data analyst',
    scrapedAt: '2026-12-19T10:00:00.000Z',
};

describe('withDescriptionField', () => {
    it('sets null when a source does not provide descriptionText', () => {
        const result = withDescriptionField(base);
        expect('descriptionText' in result).toBe(true);
        expect(result.descriptionText).toBeNull();
    });

    it('keeps verified text when the source provides it', () => {
        const result = withDescriptionField({ ...base, descriptionText: 'Full text.' });
        expect(result.descriptionText).toBe('Full text.');
    });

    it('keeps other fields unchanged and does not mutate the input', () => {
        const result = withDescriptionField(base);
        expect(result).toEqual({ ...base, descriptionText: null });
        expect('descriptionText' in base).toBe(false);
    });
});
