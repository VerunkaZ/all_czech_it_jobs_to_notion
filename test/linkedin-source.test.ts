import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    call: vi.fn(),
    dataset: vi.fn(),
    listItems: vi.fn(),
}));

vi.mock('apify', () => ({
    Actor: {
        call: mocks.call,
        apifyClient: { dataset: mocks.dataset },
    },
    log: { info: vi.fn() },
}));

import { runLinkedInJobs } from '../src/sources.js';

describe('LinkedIn Store Actor source', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.dataset.mockReturnValue({ listItems: mocks.listItems });
    });

    it('sends all titles and cities in one run, caps and deduplicates results, and normalizes postings', async () => {
        mocks.call.mockResolvedValue({ defaultDatasetId: 'dataset' });
        mocks.listItems.mockResolvedValue({
            items: [
                {
                    title: 'Data Engineer',
                    company: 'Example Co',
                    location: 'Praha',
                    url: 'https://www.linkedin.com/jobs/view/123',
                    query: 'data engineer',
                },
                { title: 'Data Engineer', url: 'https://www.linkedin.com/jobs/view/123' },
                {
                    title: 'Data Analyst',
                    companyName: 'Another Co',
                    jobUrl: 'https://www.linkedin.com/jobs/view/456',
                    query: 'data analyst',
                },
                {
                    title: 'Python Engineer',
                    url: 'https://www.linkedin.com/jobs/view/789',
                    query: 'python',
                },
                {
                    title: 'Data Scientist',
                    url: 'https://www.linkedin.com/jobs/view/999',
                    query: 'data scientist',
                },
            ],
        });

        const offers = await runLinkedInJobs(['data engineer', 'python'], 3, ['Praha', 'Brno']);

        expect(mocks.call).toHaveBeenCalledExactlyOnceWith('BHzefUZlZRKWxkTck', {
            titles: ['data engineer', 'python'],
            locations: ['Praha', 'Brno'],
            rows: 3,
        });
        expect(mocks.listItems).toHaveBeenCalledTimes(1);
        expect(offers).toMatchObject([
            {
                id: 'https://www.linkedin.com/jobs/view/123',
                source: 'linkedin.com',
                title: 'Data Engineer',
                company: 'Example Co',
                location: 'Praha',
                query: 'data engineer',
            },
            {
                id: 'https://www.linkedin.com/jobs/view/456',
                source: 'linkedin.com',
                title: 'Data Analyst',
                company: 'Another Co',
                query: 'data analyst',
            },
            {
                id: 'https://www.linkedin.com/jobs/view/789',
                source: 'linkedin.com',
                title: 'Python Engineer',
                query: 'python',
            },
        ]);
    });

    it('uses Czech Republic when no city is configured and returns multiple offers', async () => {
        mocks.call.mockResolvedValue({ defaultDatasetId: 'dataset' });
        mocks.listItems.mockResolvedValue({
            items: [
                { title: 'Data Engineer', url: 'https://www.linkedin.com/jobs/view/1' },
                { title: 'Data Analyst', url: 'https://www.linkedin.com/jobs/view/2' },
            ],
        });

        const offers = await runLinkedInJobs(['data engineer', 'data analyst'], 5, []);

        expect(mocks.call).toHaveBeenCalledExactlyOnceWith('BHzefUZlZRKWxkTck', {
            titles: ['data engineer', 'data analyst'],
            locations: ['Czech Republic'],
            rows: 5,
        });
        expect(offers).toHaveLength(2);
    });

    it('does not start an Actor run when there are no titles or no result capacity', async () => {
        expect(await runLinkedInJobs([], 5, [])).toEqual([]);
        expect(await runLinkedInJobs(['data engineer'], 0, [])).toEqual([]);
        expect(mocks.call).not.toHaveBeenCalled();
    });
});
