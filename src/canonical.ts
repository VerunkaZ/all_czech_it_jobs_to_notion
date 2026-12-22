/** Canonicalize only proven job identifiers and known tracking parameters. */
export function canonicalId(value: string): string {
    try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();
        const job = /^(?:\/rpd|\/pd)\/(\d+)(?:\/|$)/.exec(url.pathname);
        if ((host === 'jobs.cz' || host.endsWith('.jobs.cz')) && job) return `jobs.cz:${job[1]}`;
        if (['www.linkedin.com', 'linkedin.com'].includes(host)) {
            const id = /^\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/.exec(url.pathname)?.[1];
            if (id) return `linkedin.com:${id}`;
        }
        for (const key of [...url.searchParams.keys()]) {
            if (/^(?:utm_[a-z0-9_]+|gclid|fbclid|msclkid)$/i.test(key)) url.searchParams.delete(key);
        }
        url.searchParams.sort();
        return url.href;
    } catch {
        return value;
    }
}
