import { expect, test } from 'vitest';
import { buildDescriptionToggle } from '../src/description.js';
import type { JobOffer } from '../src/types.js';
test('complete text beyond one request has a write representation', () => {
    const offer: JobOffer = {
        id: 'fixture',
        source: 'jobs.cz',
        title: 'Developer',
        company: null,
        location: null,
        salary: null,
        url: 'https://example.invalid/job',
        query: 'Developer',
        scrapedAt: '2026-01-01T00:00:00Z',
        descriptionText: 'Č'.repeat(198001),
    };
    expect(buildDescriptionToggle(offer)).not.toBeNull();
});
