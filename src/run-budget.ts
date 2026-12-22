import type { JobOffer } from './types.js';

/** Give each represented source one turn before retaining its next candidate. */
export function selectWithinRunBudget(
    offers: JobOffer[],
    limit: number,
    pendingIds: ReadonlySet<string> = new Set(),
): JobOffer[] {
    if (offers.length <= limit) return offers;
    const groups = new Map<JobOffer['source'], JobOffer[]>();
    for (const offer of offers) {
        const group = groups.get(offer.source) ?? [];
        group.push(offer);
        groups.set(offer.source, group);
    }
    // Give recovery an opportunity even when new data fills the global budget.
    // Alternate pending and fresh offers within each source without changing their relative order.
    for (const [source, group] of groups) {
        const pending = group.filter((offer) => pendingIds.has(offer.id));
        const fresh = group.filter((offer) => !pendingIds.has(offer.id));
        if (!pending.length || !fresh.length) continue;
        const interleaved: JobOffer[] = [];
        for (let i = 0; i < Math.max(pending.length, fresh.length); i++) {
            if (pending[i]) interleaved.push(pending[i]);
            if (fresh[i]) interleaved.push(fresh[i]);
        }
        groups.set(source, interleaved);
    }
    const selected: JobOffer[] = [];
    for (let index = 0; selected.length < limit; index++) {
        for (const group of groups.values()) {
            if (group[index]) selected.push(group[index]);
            if (selected.length === limit) break;
        }
    }
    return selected;
}
