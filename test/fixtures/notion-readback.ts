export const notionFixtureSchema = Object.fromEntries(
    Object.entries({
        Name: 'title',
        Company: 'rich_text',
        Location: 'rich_text',
        Salary: 'rich_text',
        Source: 'select',
        URL: 'url',
        Query: 'rich_text',
        Scraped: 'date',
        'Application Status': 'select',
        'Listing Status': 'select',
        'Job Description': 'url',
    }).map(([name, type]) => [name, { type }]),
);
/** Synthetic Notion endpoint that reads back created toggle content instead of returning an unverified ID. */
export function mockNotionReadback(requests: { u: string; body: unknown }[], schema = notionFixtureSchema) {
    const pages = new Map<string, { id: string; type: string; toggle: { children: unknown[] } }[]>();
    const children = new Map<string, unknown[]>();
    let next = 1;
    const id = () => `2a3b4c5d-0000-4000-8000-${String(next++).padStart(12, '0')}`;
    return (u: string, init: RequestInit) => {
        const body = init.body ? JSON.parse(String(init.body)) : undefined;
        requests.push({ u, body });
        if (u.endsWith('/databases/fixture-db') && init.method === 'GET')
            return new Response(JSON.stringify({ properties: schema }));
        if (u.endsWith('/query')) return new Response(JSON.stringify({ results: [], has_more: false }));
        if (u.endsWith('/pages') && init.method === 'POST') {
            for (const [name, value] of Object.entries(body.properties ?? {})) {
                const type = schema[name]?.type;
                if (!type || !(type in (value as object)))
                    return new Response(
                        JSON.stringify({ message: 'Property payload does not match schema: ' + name }),
                        { status: 400 },
                    );
            }
            const page = id();
            const blocks = (body.children ?? []).map(
                (b: { type: string; toggle: { children: unknown[] } }) => ({ ...b, id: id() }),
            );
            pages.set(page, blocks);
            for (const b of blocks) children.set(b.id, b.toggle.children);
            return new Response(JSON.stringify({ id: page }));
        }
        const key = new URL(u).pathname.match(/\/blocks\/([^/]+)\/children$/)?.[1];
        if (key && init.method === 'GET')
            return new Response(
                JSON.stringify({ results: pages.get(key) ?? children.get(key) ?? [], has_more: false }),
            );
        throw new Error('Unapproved mock Notion request');
    };
}
