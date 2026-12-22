import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { buildDescriptionToggle } from '../src/description.js';
import type { JobOffer } from '../src/types.js';
const properties = JSON.parse(readFileSync('.actor/input_schema.json', 'utf8')).properties;
test('Console and runtime use the same source limit', () => {
    const match = readFileSync('src/main.ts', 'utf8').match(/maxItemsPerSource\s*=\s*(\d+)/);
    expect(match).not.toBeNull();
    expect(properties.maxItemsPerSource.default).toBe(Number(match![1]));
});
test('Console exposes query input', () => expect(properties.searchQueries).toBeDefined());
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
