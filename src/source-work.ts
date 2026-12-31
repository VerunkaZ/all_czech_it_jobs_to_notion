import { AsyncLocalStorage } from "node:async_hooks";

export type CollectionLimit = "time_limit" | "request_limit";
export type SourceWork = {
  limitedBy?: CollectionLimit;
  reason?:
    | ReturnType<typeof failureReason>
    | "child_failed"
    | "access_refused"
    | "all_rows_rejected";
  apiRows?: number;
  listingRequests: number;
  detailRequests: number;
  screening?: Partial<Record<ScreeningReason, number>>;
  child?: {
    calls: number;
    failed?: number;
    priced: number;
    reportedUsd: number | null;
  };
};

// Scope counters to one adapter invocation, including its parallel requests.
export const sourceWork = new AsyncLocalStorage<{
  report: SourceWork;
  reserve: () => CollectionLimit | undefined;
}>();

type ScreeningReason =
  | "excludedBeforeDetail"
  | "invalidDetail"
  | "excludedAfterDetail"
  | "candidateLimit"
  | "invalidId"
  | "missingTitle"
  | "invalidLink"
  | "duplicateId";

export function countScreening(reason: ScreeningReason) {
  const report = sourceWork.getStore()?.report;
  if (!report) return;
  const counts = (report.screening ??= {} as Partial<
    Record<ScreeningReason, number>
  >);
  counts[reason] = (counts[reason] ?? 0) + 1;
}

export function reserveRequest() {
  const scope = sourceWork.getStore();
  if (!scope) return true;
  const limit = scope.reserve();
  if (limit) scope.report.limitedBy = limit;
  return !limit;
}

// Distinguish an intentional stop from a failed HTTP request. Multi-page
// readers can finish with the offers they already parsed.
export class CollectionStopped extends Error {}

export async function untilLimit<T>(
  request: Promise<T>,
): Promise<T | undefined> {
  try {
    return await request;
  } catch (error) {
    if (!(error instanceof CollectionStopped)) throw error;
    return undefined;
  }
}

export function countRequest(kind: "listing" | "detail") {
  if (!reserveRequest()) throw new CollectionStopped();
  const work = sourceWork.getStore()?.report;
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
  const work = sourceWork.getStore()?.report;
  if (work) work.reason ??= reason;
  return reason;
}
