/**
 * One stable key per posting, shared by every source.
 *
 * Jobs.cz postings are identified by the number in /rpd/<number>/ or /pd/<number>.
 * The same postings appear on any jobs.cz subdomain (e.g. o2.jobs.cz/pd/<number>)
 * and in aggregators such as junior.guru, prace.cz and others, so every such URL
 * maps to the same key and the duplicate is dropped by id.
 */
export function canonicalId(url: string): string {
    const jobsCz = url.match(/jobs\.cz\/(?:rpd|pd)\/(\d+)/);
    if (jobsCz) return `jobs.cz:${jobsCz[1]}`;
    return url.split('?')[0];
}
