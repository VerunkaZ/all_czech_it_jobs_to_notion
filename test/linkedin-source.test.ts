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

    it('searches each title in each city, caps and deduplicates results, and normalizes postings', async () => {
        mocks.call.mockResolvedValue({ defaultDatasetId: 'dataset' });
        mocks.listItems
            .mockResolvedValueOnce({
                items: [{
                    title: 'Data Engineer',
                    company: 'Example Co',
                    location: 'Praha',
                    url: 'https://www.linkedin.com/jobs/view/123',
                }],
            })
            .mockResolvedValueOnce({
                items: [
                    { title: 'Data Engineer', url: 'https://www.linkedin.com/jobs/view/123' },
                    { title: 'Data Analyst', companyName: 'Another Co', jobUrl: 'https://www.linkedin.com/jobs/view/456' },
                ],
            })
            .mockResolvedValueOnce({
                items: [{ title: 'Python Engineer', url: 'https://www.linkedin.com/jobs/view/789' }],
            });

        const offers = await runLinkedInJobs(['data engineer', 'python'], 3, ['Praha', 'Brno']);

        expect(mocks.call).toHaveBeenNthCalledWith(1, 'BHzefUZlZRKWxkTck', {
            title: 'data engineer',
            location: 'Praha',
            rows: 3,
        });
        expect(mocks.call).toHaveBeenNthCalledWith(2, 'BHzefUZlZRKWxkTck', {
            title: 'data engineer',
            location: 'Brno',
            rows: 2,
        });
        expect(mocks.call).toHaveBeenNthCalledWith(3, 'BHzefUZlZRKWxkTck', {
            title: 'python',
            location: 'Praha',
            rows: 1,
        });
        expect(mocks.call).toHaveBeenCalledTimes(3);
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
                query: 'data engineer',
            },
            {
                id: 'https://www.linkedin.com/jobs/view/789',
                title: 'Python Engineer',
                query: 'python',
            },
        ]);
    });

    it('uses Czech Republic when no single city is configured', async () => {
        mocks.call.mockResolvedValue({ defaultDatasetId: 'dataset' });
        mocks.listItems.mockResolvedValue({ items: [] });

        await runLinkedInJobs(['data engineer'], 5, []);

        expect(mocks.call).toHaveBeenCalledWith('BHzefUZlZRKWxkTck', {
            title: 'data engineer',
            location: 'Czech Republic',
            rows: 5,
        });
    });
});
