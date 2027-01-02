import { countRequest } from "../source-work.js";
import { currentProxyDispatcher } from "../proxy.js";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

/**
 * Fetches a page as text with a browser-like User-Agent and a timeout.
 */
export async function fetchText(
  url: string,
  timeoutMs = 30_000,
  kind: "listing" | "detail" = "listing",
): Promise<string> {
  const dispatcher = await currentProxyDispatcher();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    countRequest(kind);
    const response = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, "Accept-Language": "cs,en;q=0.8" },
      signal: controller.signal,
      ...(dispatcher ? { dispatcher } : {}),
    } as RequestInit);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} for ${url}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}
