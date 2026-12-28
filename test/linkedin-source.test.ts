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

    it('stops after the first city when distinct normalized postings fill the cap', async () => {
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
            titles: ['data engineer'],
            locations: ['Praha'],
            companyProfile: false,
            enrichCompany: false,
            rows: 3,
        });
        expect(mocks.listItems).toHaveBeenCalledTimes(1);
        expect(offers).toMatchObject([
            {
                id: 'linkedin.com:123',
                url: 'https://www.linkedin.com/jobs/view/123',
                source: 'linkedin.com',
                title: 'Data Engineer',
                company: 'Example Co',
                location: 'Praha',
                query: 'data engineer',
            },
            {
                id: 'linkedin.com:456',
                url: 'https://www.linkedin.com/jobs/view/456',
                source: 'linkedin.com',
                title: 'Data Analyst',
                company: 'Another Co',
                query: 'data analyst',
            },
            {
                id: 'linkedin.com:789',
                url: 'https://www.linkedin.com/jobs/view/789',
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

        const options = { locations: ['Czech Republic'], companyProfile: false, enrichCompany: false };
        expect(mocks.call.mock.calls).toEqual([
            ['BHzefUZlZRKWxkTck', { ...options, titles: ['data engineer'], rows: 5 }],
            ['BHzefUZlZRKWxkTck', { ...options, titles: ['data analyst'], rows: 3 }],
        ]);
        expect(mocks.listItems).toHaveBeenCalledTimes(2);
        expect(offers.map(offer => offer.id)).toEqual(['linkedin.com:1', 'linkedin.com:2']);
    });

    it('searches each city in order and counts a repeated posting only once', async () => {
        mocks.call.mockResolvedValue({ defaultDatasetId: 'dataset' });
        const row = { title: 'Data Engineer', url: 'https://www.linkedin.com/jobs/view/123' };
        mocks.listItems.mockResolvedValueOnce({ items: [row] })
            .mockResolvedValueOnce({ items: [{ ...row, url: row.url + '?trackingId=fixture' }] })
            .mockResolvedValueOnce({ items: [] })
            .mockResolvedValueOnce({ items: [{ title: 'Data Analyst', url: 'https://www.linkedin.com/jobs/view/456' }] });
        const offers = await runLinkedInJobs(['data engineer', 'data analyst'], 2, ['Praha', 'Brno']);
        const call = (title: string, city: string, rows: number) => [
            'BHzefUZlZRKWxkTck',
            { titles: [title], locations: [city], rows, companyProfile: false, enrichCompany: false },
        ];
        expect(mocks.call.mock.calls).toEqual([
            call('data engineer', 'Praha', 2),
            call('data engineer', 'Brno', 1),
            call('data analyst', 'Praha', 1),
            call('data analyst', 'Brno', 1),
        ]);
        expect(offers.map(offer => offer.id)).toEqual(['linkedin.com:123', 'linkedin.com:456']);
    });

    it('does not start an Actor run when there are no titles or no result capacity', async () => {
        expect(await runLinkedInJobs([], 5, [])).toEqual([]);
        expect(await runLinkedInJobs(['data engineer'], 0, [])).toEqual([]);
        expect(mocks.call).not.toHaveBeenCalled();
    });
});
