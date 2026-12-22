import { Actor } from 'apify';
import { canonicalId } from './canonical.js';
import { descriptionState } from './description.js';
import type { JobOffer } from './types.js';

// Persisted between runs in the default key-value store so each scheduled run
// only reports offers it has not seen before.
const STORE_KEY = 'SEEN_JOB_IDS';

export async function loadSeenIds(): Promise<Set<string>> {
    const stored = await Actor.getValue<string[]>(STORE_KEY);
    return new Set(stored ?? []);
}

export async function saveSeenIds(ids: Set<string>): Promise<void> {
    // Keep the list bounded so the store does not grow forever.
    const arr = [...ids].slice(-20000);
    await Actor.setValue(STORE_KEY, arr);
}

/** Prefer a complete description for an exact, stable vacancy identity. */
export function deduplicateOffers(offers: JobOffer[]): JobOffer[] {
    const groups: JobOffer[] = [];
    const aliases = new Map<string, number>();
    const keys = (o: JobOffer) => [
        canonicalId(o.id),
        canonicalId(o.url),
        ...(o.resolvedUrl ? [canonicalId(o.resolvedUrl)] : []),
    ];
    const rank = (o: JobOffer) => ({ missing: 0, partial: 1, complete: 2 })[descriptionState(o)];
    for (const offer of offers) {
        const keysForOffer = keys(offer);
        const indexes = [
            ...new Set(keysForOffer.map((k) => aliases.get(k)).filter((v): v is number => v !== undefined)),
        ];
        // Conflicting links/IDs need human review rather than merging unrelated vacancies.
        if (indexes.length > 1) {
            groups.push(offer);
            continue;
        }
        const index = indexes[0] ?? groups.length;
        if (index === groups.length) groups.push(offer);
        else if (rank(offer) > rank(groups[index])) groups[index] = offer;
        for (const key of keysForOffer) aliases.set(key, index);
    }
    return groups;
}

export function filterNew(offers: JobOffer[], seen: Set<string>): JobOffer[] {
    return deduplicateOffers(offers).filter(
        (o) =>
            !seen.has(o.id) &&
            !seen.has(canonicalId(o.url)) &&
            !(o.resolvedUrl && seen.has(canonicalId(o.resolvedUrl))),
    );
}
