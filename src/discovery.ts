import type { JobOffer } from './types.js';

export type Discovery = {
    offers: JobOffer[];
    requests: number;
    datasetReads?: number;
    discovery:
        | 'complete'
        | 'empty'
        | 'budget_exhausted'
        | 'unrecognized'
        | 'partial_error'
        | 'failed'
        | 'no_queries';
};

/** Interleave surviving vacancies, in stable order within each search. */
export function fairTake(offers: JobOffer[], limit: number): JobOffer[] {
    if (offers.length <= limit) return offers;
    const groups = new Map<string, JobOffer[]>();
    for (const offer of offers) {
        const group = groups.get(offer.query) ?? [];
        group.push(offer);
        groups.set(offer.query, group);
    }
    const result: JobOffer[] = [];
    for (let i = 0; result.length < limit; i++) {
        for (const group of groups.values()) {
            if (group[i]) result.push(group[i]);
            if (result.length === limit) break;
        }
    }
    return result;
}
