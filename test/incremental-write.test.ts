import { withDatabaseSchema } from "./notion-schema-fixture.js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const io = vi.hoisted(() => ({
  input: vi.fn(),
  data: vi.fn(),
  seen: vi.fn(),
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
    setValue: io.seen,
    pushData: io.data,
    call: io.call,
    apifyClient: {
      dataset: (id: string) => ({ listItems: () => io.items(id) }),
    },
  },
  log: { info: io.info, warning: io.warn },
}));

const row = (n: number) => ({
  url: "https://example.com/job/" + n,
  title: "Data Engineer",
  location: "Brno",
  description_text: "Fixture body " + n,
});
const sourceOf = (params: Record<string, unknown>) =>
  params.results_wanted ? "jobs" : params.searchQuery ? "profesia" : "startup";

let pages: { source: string; url: string }[] = [];

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  let time = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => (time += 1000));
  pages = [];
  io.input.mockReturnValue({
    sources: ["jobs.cz", "profesia.cz"],
    searchQueries: ["data"],
    cities: [],
    groupDataBi: true,
    maxItemsPerSource: 3,
  });
  io.items.mockImplementation((id: string) => ({
    items: [row(id === "profesia" ? 1 : id === "startup" ? 3 : 2)],
  }));
  io.request.mockImplementation(async (url: string, init: RequestInit) => {
    if (String(url).endsWith("/query"))
      return Response.json({ results: [], has_more: false });
    const body = JSON.parse(String(init.body));
    pages.push({
      source: body.properties.Source.select.name,
      url: body.properties.URL.url,
    });
    return Response.json({});
  });
  vi.stubGlobal("fetch", withDatabaseSchema(io.request));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function quality(source: string) {
  const prefix = "SOURCE_QUALITY " + source + ": ";
  return JSON.parse(
    io.info.mock.calls
      .find(([line]) => line.startsWith(prefix))![0]
      .slice(prefix.length),
  );
}

// Hold Jobs.cz collection until another source has written its first page,
// so write order in these tests does not depend on mock timing.
async function holdJobs(name: string) {
  while (name === "jobs" && pages.length === 0)
    await new Promise((resolve) => setTimeout(resolve, 5));
}

test("a finished source is written and its seen IDs saved while a slower source still collects", async () => {
  let releaseJobs!: () => void;
  io.call.mockImplementation((_id: string, params: Record<string, unknown>) => {
    const name = sourceOf(params);
    if (name !== "jobs") return Promise.resolve({ defaultDatasetId: name });
    return new Promise((resolve) => {
      releaseJobs = () => resolve({ defaultDatasetId: name });
    });
  });

  const running = import("../src/main.js");
  await vi.waitFor(() => expect(pages).toHaveLength(1));
  expect(pages[0]).toEqual({ source: "profesia.cz", url: row(1).url });
  // The seen set is persisted after this source, before Jobs.cz finishes.
  await vi.waitFor(() =>
    expect(io.seen).toHaveBeenCalledWith("SEEN_JOB_IDS", [row(1).url]),
  );
  expect(io.data.mock.calls.map(([batch]) => batch.map((o) => o.url))).toEqual([
    [row(1).url],
  ]);

  releaseJobs();
  await running;
  expect(pages.map((page) => page.source)).toEqual(["profesia.cz", "jobs.cz"]);
  expect(io.seen.mock.calls.at(-1)).toEqual([
    "SEEN_JOB_IDS",
    [row(1).url, row(2).url],
  ]);
  expect(quality("profesia.cz")).toMatchObject({ written: 1 });
  expect(quality("jobs.cz")).toMatchObject({ written: 1 });
});

test("collection of the next source continues while a write is still pending", async () => {
  io.input.mockReturnValue({
    sources: ["jobs.cz", "profesia.cz", "startupjobs.cz"],
    searchQueries: ["data"],
    cities: [],
    groupDataBi: true,
    maxItemsPerSource: 3,
  });
  const called: string[] = [];
  io.call.mockImplementation(
    async (_id: string, params: Record<string, unknown>) => {
      const name = sourceOf(params);
      called.push(name);
      return { defaultDatasetId: name };
    },
  );
  let releasePage!: () => void;
  io.request.mockImplementation((url: string, init: RequestInit) => {
    if (String(url).endsWith("/query"))
      return Promise.resolve(Response.json({ results: [], has_more: false }));
    const body = JSON.parse(String(init.body));
    pages.push({
      source: body.properties.Source.select.name,
      url: body.properties.URL.url,
    });
    if (pages.length > 1) return Promise.resolve(Response.json({}));
    return new Promise((resolve) => {
      releasePage = () => resolve(Response.json({}));
    });
  });
  vi.stubGlobal("fetch", withDatabaseSchema(io.request));

  const running = import("../src/main.js");
  await vi.waitFor(() => expect(pages).toHaveLength(1));
  // StartupJobs is collected even though the first page write has not returned.
  await vi.waitFor(() => expect(called).toContain("startup"));
  releasePage();
  await running;
  expect(pages.map((page) => page.source).sort()).toEqual([
    "jobs.cz",
    "profesia.cz",
    "startupjobs.cz",
  ]);
});

test("a failed page write for one source does not block the next source", async () => {
  io.request.mockImplementation(async (url: string, init: RequestInit) => {
    if (String(url).endsWith("/query"))
      return Response.json({ results: [], has_more: false });
    const body = JSON.parse(String(init.body));
    const source = body.properties.Source.select.name;
    pages.push({ source, url: body.properties.URL.url });
    return source === "profesia.cz"
      ? new Response(null, { status: 400 })
      : Response.json({});
  });
  vi.stubGlobal("fetch", withDatabaseSchema(io.request));
  io.call.mockImplementation(
    async (_id: string, params: Record<string, unknown>) => {
      const name = sourceOf(params);
      await holdJobs(name);
      return { defaultDatasetId: name };
    },
  );

  await import("../src/main.js");
  expect(pages.map((page) => page.source)).toEqual(["profesia.cz", "jobs.cz"]);
  expect(quality("profesia.cz")).toMatchObject({ written: 0 });
  expect(quality("jobs.cz")).toMatchObject({ written: 1 });
  const summaries = [...io.info.mock.calls, ...io.warn.mock.calls]
    .map(([line]) => line)
    .filter((line) => line.startsWith("NOTION_SYNC"));
  expect(summaries).toContain(
    "NOTION_SYNC profesia.cz failed: 0/1 written, 1 failed.",
  );
  expect(summaries).toContain("NOTION_SYNC partial: 1/2 written, 1 failed.");
});

test("a failed seen-ID save after one source is retried and does not lose later writes", async () => {
  io.call.mockImplementation(
    async (_id: string, params: Record<string, unknown>) => {
      const name = sourceOf(params);
      await holdJobs(name);
      return { defaultDatasetId: name };
    },
  );
  io.seen
    .mockRejectedValueOnce(new Error("store unavailable"))
    .mockResolvedValue(undefined);

  await import("../src/main.js");
  expect(pages.map((page) => page.source)).toEqual(["profesia.cz", "jobs.cz"]);
  expect(io.seen.mock.calls.at(-1)).toEqual([
    "SEEN_JOB_IDS",
    [row(1).url, row(2).url],
  ]);
  expect(quality("jobs.cz")).toMatchObject({ written: 1 });
});
