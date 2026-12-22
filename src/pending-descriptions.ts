import { createHash } from 'node:crypto';
import { Actor } from 'apify';
import { canonicalId } from './canonical.js';
import type { JobOffer } from './types.js';

type VerifiedAlias = { originalUrl: string; resolvedUrl: string; pageId: string };
const MAX_ALIASES = 20000;
const uuid = (value: unknown): value is string =>
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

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
        const metadata = pendingMetadata(entry as JobOffer);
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
    // Default run storage cannot retain cross-run aliases. Keep only the verified page identity in this destination's named store.
    const rawAliases = await store.getValue<VerifiedAlias[]>('VERIFIED_ALIASES');
    if (rawAliases !== null && rawAliases !== undefined && !Array.isArray(rawAliases))
        throw new Error('Invalid verified-alias storage');
    const aliases = new Map<string, VerifiedAlias>();
    const keyOf = (entry: VerifiedAlias) => entry.pageId + '|' + canonicalId(entry.resolvedUrl);
    for (const item of rawAliases ?? []) {
        if (
            !item ||
            !uuid(item.pageId) ||
            typeof item.originalUrl !== 'string' ||
            typeof item.resolvedUrl !== 'string'
        )
            throw new Error('Invalid verified-alias entry');
        const alias = { originalUrl: item.originalUrl, resolvedUrl: item.resolvedUrl, pageId: item.pageId };
        aliases.set(keyOf(alias), alias);
    }
    let aliasDirty = false;
    function applyVerifiedAliases(existing: Map<string, string[]>) {
        // Validate against the original URL index before inserting aliases. An archived or removed page is not a match.
        const original = new Map(existing);
        for (const [key, entry] of aliases) {
            const ids = original.get(canonicalId(entry.originalUrl)) ?? [];
            if (ids.length !== 1 || ids[0] !== entry.pageId) {
                aliases.delete(key);
                aliasDirty = true;
                continue;
            }
            const alias = canonicalId(entry.resolvedUrl);
            existing.set(alias, [...new Set([...(existing.get(alias) ?? []), entry.pageId])]);
        }
    }
    function rememberVerifiedAlias(offer: JobOffer, pageId: string | undefined) {
        if (!uuid(pageId) || !offer.resolvedUrl || canonicalId(offer.url) === canonicalId(offer.resolvedUrl))
            return;
        const alias = { originalUrl: offer.url, resolvedUrl: offer.resolvedUrl, pageId };
        if (aliases.get(keyOf(alias))?.originalUrl === alias.originalUrl) return;
        aliases.delete(keyOf(alias));
        aliases.set(keyOf(alias), alias);
        aliasDirty = true;
        while (aliases.size > MAX_ALIASES) aliases.delete(aliases.keys().next().value!);
    }
    const persist = async () => {
        if (aliasDirty) {
            await store.setValue('VERIFIED_ALIASES', [...aliases.values()]);
            aliasDirty = false;
        }
        await store.setValue('ENTRIES', [...entries.values()]);
    };
    return { entries, persist, applyVerifiedAliases, rememberVerifiedAlias };
}
