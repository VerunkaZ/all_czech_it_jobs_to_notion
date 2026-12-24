import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setImmediate as tick } from "node:timers/promises";

const io = vi.hoisted(() => ({
  input: vi.fn(),
  data: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  call: vi.fn(),
  items: vi.fn(),
  request: vi.fn(),
}));
vi.mock("apify", () => ({
  Actor: {
    init: vi.fn(),
    exit: vi.fn(),
    getInput: io.input,
    getValue: vi.fn(),
    setValue: vi.fn(),
    pushData: io.data,
    call: io.call,
    apifyClient: {
      dataset: (id: string) => ({ listItems: () => io.items(id) }),
    },
  },
  log: { info: io.info, warning: io.warn },
}));

const childSources = ["jobs.cz", "profesia.cz", "startupjobs.cz"];
const selection = (sources = childSources, options = {}) =>
  io.input.mockReturnValue({
    sources,
    searchQueries: ["data"],
    cities: ["Brno"],
    groupDataBi: true,
    maxItemsPerSource: 3,
    ...options,
  });
const row = (n: number) => ({
  url: "https://example.com/job/" + n,
  title: "Data Engineer",
  location: "Brno",
  description_text: "Fixture body " + n,
});
function quality(source: string) {
  const prefix = "SOURCE_QUALITY " + source + ": ";
  return JSON.parse(
    io.info.mock.calls
      .find(([line]) => line.startsWith(prefix))![0]
      .slice(prefix.length),
  );
}
let now = 0;
beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  vi.stubGlobal("fetch", io.request);
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  let time = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => (time += 1000));
  io.request.mockImplementation(async (url) =>
    Response.json(
      String(url).endsWith("/query") ? { results: [], has_more: false } : {},
    ),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("two child runs overlap, the earliest source wins a tie, and page writes remain serial", async () => {
  selection();
  let active = 0,
    peak = 0,
    writing = 0,
    peakWrites = 0;
  const finished: string[] = [];
  io.call.mockImplementation(async (_id, params) => {
    const name = params.results_wanted
      ? "jobs"
      : params.searchQuery
        ? "profesia"
        : "startup";
    peak = Math.max(peak, ++active);
    await tick();
    if (name === "jobs") await tick();
    active--;
    finished.push(name);
    return {
      defaultDatasetId: name,
      usageTotalUsd: name === "jobs" ? 0.1 : 0.2,
    };
  });
  io.items.mockImplementation((id) => ({
    items:
      id === "startup"
        ? [row(3)]
        : id === "profesia"
          ? [row(1), row(2)]
          : [row(1)],
  }));
  const pages: string[] = [];
  io.request.mockImplementation(async (url, init) => {
    if (url.endsWith("/query"))
      return Response.json({ results: [], has_more: false });
    peakWrites = Math.max(peakWrites, ++writing);
    pages.push(JSON.parse(init.body).properties.Source.select.name);
    await tick();
    writing--;
    return Response.json({});
  });
  await import("../src/main.js");
  expect(peak).toBe(2);
  expect(finished[0]).toBe("profesia");
  expect(peakWrites).toBe(1);
  expect(pages).toEqual(childSources);
  expect(quality("jobs.cz").child.reportedUsd).toBe(0.1);
  expect(quality("profesia.cz")).toMatchObject({
    duplicates: 1,
    written: 1,
    child: { reportedUsd: 0.2 },
  });
  expect(io.data.mock.calls[0][0].map((item) => item.url)).toEqual(
    [1, 2, 3].map((n) => row(n).url),
  );
});

test("one stalled listing does not block the next two native sources and one failure does not stop the rest", async () => {
  selection(["jobsik.cz", "cocuma.cz", "jenfirmy.cz"]);
  const done: string[] = [];
  let active = 0,
    peak = 0;
  io.request.mockImplementation(async (arg) => {
    const host = new URL(arg).hostname.replace(/^www\./, "");
    if (host === "api.notion.com")
      return Response.json({ results: [], has_more: false });
    peak = Math.max(peak, ++active);
    if (host === "jobsik.cz") await tick();
    done.push(host);
    active--;
    return new Response("", { status: host === "cocuma.cz" ? 503 : 200 });
  });
  await import("../src/main.js");
  expect(peak).toBe(2);
  expect(done).toEqual(["cocuma.cz", "jenfirmy.cz", "jobsik.cz"]);
  expect(quality("cocuma.cz")).toMatchObject({
    status: "failed",
    reason: "http_503",
    listingRequests: 1,
  });
  expect(quality("jenfirmy.cz")).toMatchObject({
    status: "ok",
    listingRequests: 1,
  });
  expect(quality("jobsik.cz")).toMatchObject({
    status: "ok",
    listingRequests: 1,
  });
});
