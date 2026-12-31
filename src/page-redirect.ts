export interface PageResponse {
  status: number;
  location?: string;
  html?: string;
  tooLarge?: boolean;
}

export interface RedirectedPage {
  page: PageResponse;
  url: URL;
  redirected: boolean;
  secondRedirect: boolean;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Read the original page and follow no more than one HTTP redirect. */
export async function readPageFollowingOneRedirect(
  initialUrl: URL,
  readPage: (url: URL) => Promise<PageResponse>,
): Promise<RedirectedPage> {
  let url = initialUrl;
  let page = await readPage(url);
  let redirected = false;

  if (REDIRECT_STATUSES.has(page.status) && page.location) {
    url = new URL(page.location, url);
    redirected = true;
    page = await readPage(url);
  }

  return {
    page,
    url,
    redirected,
    secondRedirect: REDIRECT_STATUSES.has(page.status),
  };
}

export function jobsSecondTarget(initial: URL, first: RedirectedPage) {
  const hosts = ["jobs.cz", "www.jobs.cz"];
  if (
    !hosts.includes(initial.hostname) ||
    !first.redirected ||
    !first.secondRedirect ||
    !first.page.location
  )
    return null;
  const target = new URL(first.page.location, first.url);
  if (!hosts.includes(first.url.hostname) && target.origin !== first.url.origin)
    return null;
  const key = (url: URL) => url.origin + url.pathname + url.search;
  if (key(target) === key(initial) || key(target) === key(first.url))
    return null;
  return target;
}
