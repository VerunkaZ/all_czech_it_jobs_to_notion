import { expect, test } from 'vitest';
import { canonicalId } from '../src/canonical.js';
import { deduplicateOffers } from '../src/dedup.js';
import type { JobOffer } from '../src/types.js';
const offer = {
    id: 'jobs.cz:42',
    url: 'https://www.jobs.cz/rpd/42/',
    source: 'jobs.cz',
    title: 'Data Engineer',
    company: 'Fixture Co',
    location: 'Brno',
    salary: null,
    query: '',
    scrapedAt: '2026-12-22T00:00:00Z',
} as JobOffer;
test('preserve job-identifying query and SPA fragment, remove tracking only', () => {
    expect(canonicalId('https://example.com/job?id=1&utm_source=test')).toBe('https://example.com/job?id=1');
    expect(canonicalId('https://example.com/job?id=1')).not.toBe(canonicalId('https://example.com/job?id=2'));
    expect(canonicalId('https://example.com/jobs#/1')).not.toBe(canonicalId('https://example.com/jobs#/2'));
    expect(canonicalId('https://otherjobs.cz/rpd/42/')).not.toBe('jobs.cz:42');
});
test('same Jobs.cz vacancy across source domains chooses full text, different IDs stay distinct', () => {
    const full = {
        ...offer,
        id: 'junior.guru:fixture',
        source: 'junior.guru' as const,
        url: 'https://company.jobs.cz/pd/42',
        descriptionText: 'Responsibilities and requirements.',
    };
    const another = { ...offer, id: 'jobs.cz:43', url: 'https://www.jobs.cz/rpd/43/' };
    expect(deduplicateOffers([offer, full, another])).toEqual([full, another]);
});
test('verified resolved employer URL merges cross-source duplicates without a title-company guess', () => {
    const ats = {
        ...offer,
        id: 'lever:fixture',
        source: 'lever.co' as const,
        url: 'https://jobs.lever.co/fixture/123',
        descriptionText: 'Full role.',
    };
    const alias = {
        ...offer,
        source: 'getjob.cz' as const,
        id: 'getjob.cz:123',
        url: 'https://getjob.cz/prace/fixture',
        resolvedUrl: ats.url,
    };
    expect(deduplicateOffers([alias, ats])).toEqual([ats]);
    expect(deduplicateOffers([{ ...alias, resolvedUrl: undefined }, ats])).toHaveLength(2);
});
