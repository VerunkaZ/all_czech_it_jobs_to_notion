import { AsyncLocalStorage } from "node:async_hooks";

export type SourceWork = {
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
