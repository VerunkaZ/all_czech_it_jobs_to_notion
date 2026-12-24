import { AsyncLocalStorage } from "node:async_hooks";

export type SourceWork = {
  reason?: ReturnType<typeof failureReason>;
  listingRequests: number;
  detailRequests: number;
  child?: { calls: number; priced: number; reportedUsd: number | null };
};

// Scope counters to one adapter invocation, including its parallel requests.
export const sourceWork = new AsyncLocalStorage<SourceWork>();

export function countRequest(kind: "listing" | "detail") {
  const work = sourceWork.getStore();
  if (work) work[kind === "listing" ? "listingRequests" : "detailRequests"]++;
}

// Only return fixed labels or a three-digit status. Messages can include URLs or response bodies.
export function failureReason(error: unknown) {
  if (!(error instanceof Error)) return "unknown";
  const http = error.message.match(/\bHTTP ([1-5]\d{2})\b/);
  if (http) return `http_${http[1]}` as const;
  if (error.name === "TimeoutError") return "timeout";
  if (error.name === "AbortError") return "aborted";
  if (error.message.includes("JOOBLE_API_KEY")) return "missing_configuration";
  if (
    error instanceof SyntaxError ||
    /^(Unexpected|Unrecognized|Jooble: (invalid JSON|response has no jobs))/.test(
      error.message,
    )
  )
    return "unexpected_format";
  if (/fetch failed|request failed/i.test(error.message))
    return "request_failed";
  return "unknown";
}

export function recordSourceError(error: unknown) {
  const reason = failureReason(error);
  const work = sourceWork.getStore();
  if (work) work.reason ??= reason;
  return reason;
}
