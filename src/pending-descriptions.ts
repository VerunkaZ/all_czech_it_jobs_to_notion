import { createHash } from 'node:crypto';
import { Actor } from 'apify';
import type { JobOffer } from './types.js';

export type GeneratedDescription = { blockId: string; hash: string };
export type PendingDescription = Omit<JobOffer, 'descriptionText'> & {
    pageId?: string;
    generated?: GeneratedDescription;
    lastAttemptAt?: string;
};

/** Persist only explicitly selected metadata; no text or arbitrary provider payload. */
export function pendingMetadata(
    offer: JobOffer,
    generated?: GeneratedDescription,
    pageId?: string,
    lastAttemptAt?: string,
): PendingDescription {
    const {
        id,
        source,
        title,
        company,
        location,
        salary,
        url,
        query,
        scrapedAt,
        resolvedUrl,
        descriptionState,
    } = offer;
    return {
        id,
        source,
        title,
        company,
        location,
        salary,
        url,
        query,
        scrapedAt,
        ...(resolvedUrl ? { resolvedUrl } : {}),
        ...(descriptionState ? { descriptionState } : {}),
        ...(generated ? { generated: { blockId: generated.blockId, hash: generated.hash } } : {}),
        ...(pageId ? { pageId } : {}),
        ...(lastAttemptAt && Number.isFinite(Date.parse(lastAttemptAt)) ? { lastAttemptAt } : {}),
    };
}

export function retryCandidates(
    entries: PendingDescription[],
    sources: readonly JobOffer['source'][],
    limit: number,
): JobOffer[] {
    const perSource = new Map<string, number>();
    const result: JobOffer[] = [];
    for (const entry of [...entries].sort((a, b) =>
        (a.lastAttemptAt ?? '').localeCompare(b.lastAttemptAt ?? ''),
    )) {
        if (!sources.includes(entry.source) || (perSource.get(entry.source) ?? 0) >= limit) continue;
        perSource.set(entry.source, (perSource.get(entry.source) ?? 0) + 1);
        const {
            generated: _generated,
            pageId: _pageId,
            ...metadata
        } = pendingMetadata(entry as JobOffer, entry.generated, entry.pageId);
        result.push({ ...metadata, descriptionText: null, descriptionState: 'missing' });
    }
    return result;
}

export async function openPendingDescriptions(databaseId: string) {
    // Named store, separate for each destination. Default run storage is not durable across runs.
    const name =
        'job-description-pending-' + createHash('sha256').update(databaseId).digest('hex').slice(0, 32);
    const store = await Actor.openKeyValueStore(name);
    const raw = await store.getValue<PendingDescription[]>('ENTRIES');
    const entries = new Map<string, PendingDescription>();
    if (raw !== null && raw !== undefined && !Array.isArray(raw))
        throw new Error('Invalid pending-description storage');
    for (const item of raw ?? []) {
        if (
            !item ||
            typeof item.id !== 'string' ||
            typeof item.url !== 'string' ||
            typeof item.title !== 'string' ||
            typeof item.source !== 'string'
        )
            throw new Error('Invalid pending-description entry');
        entries.set(
            item.id,
            pendingMetadata(item as JobOffer, item.generated, item.pageId, item.lastAttemptAt),
        );
    }
    const persist = async () => {
        await store.setValue('ENTRIES', [...entries.values()]);
    };
    return { entries, persist };
}
