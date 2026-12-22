import type { JobOffer } from './types.js';

export type Discovery = {
    offers: JobOffer[];
    requests: number;
    datasetReads?: number;
    diagnostic?: string;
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

/** Retain actionable failure categories, never raw provider payloads, URLs, credentials or arbitrary messages. */
export function safeSourceError(error: unknown): string {
    if (!(error instanceof Error)) return 'Unknown source error';
    const http = error.message.match(/\bHTTP (\d{3})\b/);
    if (http) return 'HTTP ' + http[1];
    if (['AbortError', 'TimeoutError', 'TypeError', 'SyntaxError'].includes(error.name)) return error.name;
    const knownMessages = new Set([
        'Unrecognized ITjobs RSS',
        'Unrecognized Manpower IT listing',
        'Unrecognized StartupJobs row',
        'Unexpected GetJob listings format',
        'Contractors listing contract not recognized',
        'Atmoskop listing contract not recognized',
        'Child failed',
        'Invalid dataset page',
        'Discovery failed',
        'Unexpected public source URL',
        'Unexpected public source redirect',
        'Unexpected public source response',
        'Public source response too large',
        'MPSV municipality dictionary is empty.',
        'Jooble: response has no jobs array.',
        'Jooble: configure the Czech JOOBLE_API_KEY secret first.',
        'Jooble: request failed.',
        'Jooble: invalid JSON response.',
    ]);
    if (knownMessages.has(error.message)) return error.message;
    const code = (error as Error & { cause?: { code?: string } }).cause?.code;
    if (
        code &&
        /^(?:ENOTFOUND|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT)$/.test(code)
    )
        return code;
    return 'Source error (unclassified)';
}
