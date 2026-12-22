/** Bounded, unauthenticated GET transport for the exact public paths accepted by each source. */
export type PublicPage = { url: string; body: string };
export type PublicReader = (url: string) => Promise<PublicPage>;

export async function readPublicPage(
    input: string,
    allowed: (url: URL) => boolean,
    mime: RegExp,
    redirectAllowed?: (from: URL, to: URL) => boolean,
): Promise<PublicPage> {
    let url = new URL(input);
    for (let hop = 0; hop <= 1; hop++) {
        if (url.protocol !== 'https:' || url.username || url.password || url.hash || !allowed(url)) {
            throw new Error('Unexpected public source URL');
        }
        const res = await fetch(url.href, {
            redirect: 'manual',
            signal: AbortSignal.timeout(10_000),
            headers: {
                Accept: 'text/html, application/rss+xml, application/xml, text/xml',
                'User-Agent': 'all-czech-it-jobs-to-notion',
            },
        });
        if (res.status >= 300 && res.status < 400) {
            const location = res.headers.get('location');
            await res.body?.cancel();
            if (!location || hop || !redirectAllowed) throw new Error('Unexpected public source redirect');
            const next = new URL(location, url);
            if (!allowed(next) || !redirectAllowed(url, next))
                throw new Error('Unexpected public source redirect');
            url = next;
            continue;
        }
        if (!res.ok) {
            await res.body?.cancel();
            throw new Error('Public source HTTP ' + res.status);
        }
        if (!mime.test(res.headers.get('content-type') ?? '') || !res.body) {
            await res.body?.cancel();
            throw new Error('Unexpected public source response');
        }
        let size = 0,
            body = '';
        const reader = res.body.getReader(),
            decoder = new TextDecoder();
        try {
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                size += value.byteLength;
                if (size > 2_000_000) throw new Error('Public source response too large');
                body += decoder.decode(value, { stream: true });
            }
            return { url: url.href, body: body + decoder.decode() };
        } finally {
            await reader.cancel();
        }
    }
    throw new Error('Unexpected public source redirect');
}
