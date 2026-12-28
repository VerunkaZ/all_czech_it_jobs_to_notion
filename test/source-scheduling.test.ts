import { withDatabaseSchema } from "./notion-schema-fixture.js";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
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
  detail: vi.fn(),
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
  vi.stubGlobal("fetch", withDatabaseSchema(io.request));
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
  expect(quality("jobs.cz").child).toMatchObject({
    calls: 2,
    reportedUsd: 0.2,
  });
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

vi.mock("node:dns/promises", () => ({
  Resolver: class {
    async resolve4() {
      return ["93.184.216.34"];
    }
    async resolve6() {
      return [];
    }
  },
}));
vi.mock("node:https", () => ({ request: io.detail }));

const pages = () =>
  io.request.mock.calls
    .filter(([url]) => String(url).endsWith("/pages"))
    .map(([, init]) => JSON.parse(init.body));
function incomplete(reason: string, requests: number) {
  const prefix = "RUN_COLLECTION ";
  const entry = io.warn.mock.calls.find(([line]) => line.startsWith(prefix));
  expect(entry).toBeDefined();
  expect(JSON.parse(entry![0].slice(prefix.length))).toMatchObject({
    status: "incomplete",
    reason,
    requests,
  });
}
test.each(["maxCollectionRequests", "maxCollectionSeconds"])(
  "%s is an optional positive integer without a default",
  (key) => {
    const schema = JSON.parse(readFileSync(".actor/input_schema.json", "utf8"));
    expect(schema.properties[key]).toMatchObject({
      type: "integer",
      minimum: 1,
    });
    expect(schema.properties[key]).not.toHaveProperty("default");
    expect(schema.properties[key]).not.toHaveProperty("prefill");
    expect(schema.required ?? []).not.toContain(key);
  },
);
test.each([
  ["maxCollectionRequests", 0],
  ["maxCollectionRequests", 1.5],
  ["maxCollectionRequests", Number.MAX_SAFE_INTEGER + 1],
  ["maxCollectionSeconds", -1],
  ["maxCollectionSeconds", "2"],
  ["maxCollectionSeconds", null],
])("rejects %s = %s before source or Notion I/O", async (key, value) => {
  selection(childSources, { [key as string]: value });
  await expect(import("../src/main.js")).rejects.toThrow(String(key));
  expect(io.call).not.toHaveBeenCalled();
  expect(io.request).not.toHaveBeenCalled();
});
test("two workers cannot both spend the final slot, and a selected listing still gets its full description", async () => {
  selection(childSources, { maxCollectionRequests: 1 });
  io.call.mockResolvedValue({ defaultDatasetId: "first" });
  io.items.mockResolvedValue({
    items: [
      {
        url: "https://www.jobs.cz/rpd/123/",
        title: "Data Engineer",
        location: "Brno",
      },
    ],
  });
  io.detail.mockImplementation((_url, _opts, callback) =>
    Object.assign(new EventEmitter(), {
      end() {
        const res = Object.assign(new EventEmitter(), {
          statusCode: 200,
          headers: { "content-type": "text/html" },
        });
        callback(res);
        res.emit(
          "data",
          Buffer.from(
            '<script type="application/ld+json">{"@type":"JobPosting","title":"Data Engineer","description":"<p>Build reliable data pipelines.</p><ul><li>Use Python</li></ul>"}</script>',
          ),
        );
        res.emit("end");
      },
    }),
  );
  await import("../src/main.js");
  expect(io.call).toHaveBeenCalledTimes(1);
  expect(io.items).toHaveBeenCalledTimes(1);
  expect(io.detail).toHaveBeenCalledTimes(1);
  expect(pages()).toHaveLength(1);
  expect(JSON.stringify(pages()[0].children)).toContain("Use Python");
  expect(JSON.stringify(io.data.mock.calls)).not.toContain("Use Python");
  expect(quality("profesia.cz")).toMatchObject({
    status: "skipped",
    limitedBy: "request_limit",
  });
  incomplete("request_limit", 1);
});
test("both running searches finish after the deadline, but no follow-up query or waiting source starts", async () => {
  selection(childSources, {
    maxCollectionSeconds: 1,
    searchQueries: ["data", "analytics"],
  });
  io.request.mockImplementationOnce(async () => {
    now = 5000;
    return Response.json({ results: [], has_more: false });
  });
  let n = 0;
  io.call.mockImplementation(async () => {
    const id = ++n;
    await tick();
    now = 6000;
    return { defaultDatasetId: String(id) };
  });
  io.items.mockImplementation((id) => ({ items: [row(Number(id))] }));
  await import("../src/main.js");
  expect(io.call).toHaveBeenCalledTimes(2);
  expect(io.items).toHaveBeenCalledTimes(2);
  expect(pages().map((p) => p.properties.URL.url)).toEqual([
    row(1).url,
    row(2).url,
  ]);
  expect(quality("jobs.cz")).toMatchObject({
    status: "partial",
    limitedBy: "time_limit",
    written: 1,
  });
  expect(quality("startupjobs.cz").status).toBe("skipped");
  incomplete("time_limit", 2);
});
test("child starts and native pages draw from one budget and keep page one on interruption", async () => {
  selection(["jobs.cz", "jobsik.cz"], { maxCollectionRequests: 2 });
  io.call.mockResolvedValue({ defaultDatasetId: "first" });
  io.items.mockResolvedValue({ items: [row(1)] });
  const listings: string[] = [];
  io.request.mockImplementation(async (url) => {
    if (String(url).includes("api.notion.com"))
      return Response.json({ results: [], has_more: false });
    listings.push(String(url));
    return new Response(
      '<div class="job-item"><h2 class="job-item__title"><a href="/nabidka-101/">Data Engineer</a></h2></div><a href="?paginator-page=2">More</a>',
    );
  });
  await import("../src/main.js");
  expect(listings).toHaveLength(1);
  expect(pages()).toHaveLength(2);
  expect(quality("jobsik.cz")).toMatchObject({
    status: "partial",
    listingRequests: 1,
    written: 1,
  });
  incomplete("request_limit", 2);
});
test("a native source retains a verified detail when the next detail is over budget", async () => {
  selection(["itjobs.cz"], { maxCollectionRequests: 2 });
  const base = "https://www.itjobs.cz/cz/volna-mista-v-it/";
  const reads: string[] = [];
  io.request.mockImplementation(async (url) => {
    if (String(url).includes("api.notion.com"))
      return Response.json({ results: [], has_more: false });
    reads.push(String(url));
    if (String(url).includes("/rss/"))
      return new Response(
        "<rss><channel><title>ITjobs.cz</title>" +
          [1, 2]
            .map(
              (n) =>
                "<item><title>Data Engineer</title><link>" +
                base +
                n +
                "/</link><guid>" +
                n +
                "</guid></item>",
            )
            .join("") +
          "</channel></rss>",
        { headers: { "content-type": "application/rss+xml" } },
      );
    return new Response(
      '<div id="job-refnum"><strong>1</strong></div><h1><span>Data Engineer</span></h1>' +
        ["Popis", "Požadavky", "Nabídka"]
          .map(
            (h) => '<div class="job-texts"><h2>' + h + "</h2><p>SQL</p></div>",
          )
          .join("") +
        '<table class="nostyle"><tr><td>Lokalita</td><td>Brno</td></tr></table>',
      { headers: { "content-type": "text/html" } },
    );
  });
  await import("../src/main.js");
  expect(reads).toHaveLength(2);
  expect(pages().map((p) => p.properties.URL.url)).toEqual([base + "1/"]);
  expect(quality("itjobs.cz")).toMatchObject({
    status: "partial",
    listingRequests: 1,
    detailRequests: 1,
    writtenWithText: 1,
  });
  incomplete("request_limit", 2);
});

test.each([
  "lever.co",
  "greenhouse.io",
  "jobstack.it",
  "getjob.cz",
  "cocuma.cz",
])(
  "%s distinguishes a budget stop from an HTTP error and retains available matches",
  async (source) => {
    vi.stubEnv("NOTION_TOKEN", undefined);
    selection([source], {
      maxCollectionRequests: 1,
      searchQueries: ["data engineer", "python"],
    });
    io.request.mockImplementation(async () => {
      if (source === "lever.co") return Response.json([]);
      if (source === "greenhouse.io")
        return Response.json({ jobs: [], meta: { total: 0 } });
      if (source === "getjob.cz")
        return Response.json({
          nabidky: [
            {
              zdroj: { kind: "vlastni" },
              slug: "data-engineer",
              title: "Data Engineer",
              location: "Brno",
            },
          ],
          ma_dalsi: true,
        });
      return new Response(
        source === "jobstack.it"
          ? '<a href="/it-job/data-engineer/123">Data Engineer</a>'
          : '<a class="job-thumbnail" href="/job/123"><p class="job-thumbnail-title">Data Engineer</p></a>',
      );
    });
    await import("../src/main.js");
    expect(io.request).toHaveBeenCalledTimes(1);
    expect(quality(source)).toMatchObject({
      status: "partial",
      limitedBy: "request_limit",
      matched: ["lever.co", "greenhouse.io"].includes(source) ? 0 : 1,
    });
    expect(quality(source)).not.toHaveProperty("reason");
    expect(io.warn.mock.calls.some(([line]) => line.includes("board "))).toBe(
      false,
    );
    incomplete("request_limit", 1);
  },
);

for (const source of ["jobs.cz", "profesia.cz"]) {
  test(
    source +
      " searches all unique terms before filtering and checking identities",
    async () => {
      selection([source], {
        searchQueries: ["data", "data", "sql", "etl", "unused"],
        excludeKeywords: ["senior"],
      });
      const used: [string, number][] = [];
      io.call.mockImplementation(async (_actor, p) => {
        const term = p.keyword ?? p.searchQuery;
        used.push([term, p.results_wanted ?? p.maxItems]);
        return { defaultDatasetId: term, status: "SUCCEEDED" };
      });
      io.request.mockResolvedValueOnce(
        Response.json({
          results: [{ id: "old", properties: { URL: { url: row(4).url } } }],
          has_more: false,
        }),
      );
      io.items.mockImplementation((term) => ({
        items:
          term === "data"
            ? [
                { ...row(1), location: "Praha" },
                { ...row(2), title: "Senior Data Engineer" },
                { ...row(3), url: "invalid" },
                row(4),
              ]
            : term === "sql"
              ? [
                  row(1),
                  { ...row(1), url: row(1).url + "?utm_source=demo" },
                  row(5),
                ]
              : [row(6)],
      }));
      await import("../src/main.js");
      expect(used).toEqual([
        ["data", 3],
        ...(source === "jobs.cz" ? [["data", 3] as [string, number]] : []),
        ["sql", 3],
        ...(source === "jobs.cz" ? [["sql", 3] as [string, number]] : []),
        ["etl", 3],
        ...(source === "jobs.cz" ? [["etl", 3] as [string, number]] : []),
        ["unused", 3],
        ...(source === "jobs.cz" ? [["unused", 3] as [string, number]] : []),
      ]);
      expect(pages().map((p) => p.properties.URL.url)).toEqual(
        [1, 5, 6].map((n) => row(n).url),
      );
      expect(quality(source)).toMatchObject({
        status: "ok",
        kept: 3,
        written: 3,
        child: { calls: source === "jobs.cz" ? 8 : 4 },
      });
    },
  );

  test(
    source +
      " preserves the first match when the shared budget blocks the next query",
    async () => {
      selection([source], {
        searchQueries: ["data", "sql"],
        maxCollectionRequests: 1,
      });
      io.call.mockResolvedValue({ defaultDatasetId: "first" });
      io.items.mockResolvedValue({
        items: [
          row(1),
          { ...row(2), location: "Ostrava" },
          { ...row(3), title: "Accountant" },
        ],
      });
      await import("../src/main.js");
      expect(io.call).toHaveBeenCalledTimes(1);
      expect(pages().map((p) => p.properties.URL.url)).toEqual([row(1).url]);
      incomplete("request_limit", 1);
      expect(quality(source)).toMatchObject({
        status: "partial",
        limitedBy: "request_limit",
        kept: 1,
      });
    },
  );
}

test.each([0, 501, -1, 1.5, "3", null])(
  "rejects maxItemsPerSource %s before any external request",
  async (value) => {
    selection(["jobs.cz"], { maxItemsPerSource: value });
    await expect(import("../src/main.js")).rejects.toThrow(
      /maxItemsPerSource.*1.*500/,
    );
    expect(io.call).not.toHaveBeenCalled();
    expect(io.request).not.toHaveBeenCalled();
  },
);
test("rejects an unknown source before reading Notion", async () => {
  selection(["jobs.cz", "unknown-source"]);
  await expect(import("../src/main.js")).rejects.toThrow(/source/i);
  expect(io.request).not.toHaveBeenCalled();
  expect(io.call).not.toHaveBeenCalled();
});
test.each([1, 500])("retains the configured boundary %i", async (limit) => {
  selection(["jobs.cz"], { maxItemsPerSource: limit });
  io.call.mockResolvedValue({ defaultDatasetId: "empty" });
  io.items.mockResolvedValue({ items: [] });
  await import("../src/main.js");
  expect(io.call.mock.calls[0][1].results_wanted).toBe(limit);
});

test.each(["jobs.cz", "profesia.cz"])(
  "%s retains earlier offers when a later query fails",
  async (source) => {
    selection([source], { searchQueries: ["data", "sql"] });
    io.call.mockImplementation(async (_actor, params) => {
      if (params.keyword === "sql" && !params.location)
        throw Error("HTTP 503 private-marker");
      if (params.searchQuery === "sql") throw Error("HTTP 503 private-marker");
      return { defaultDatasetId: "first" };
    });
    io.items.mockResolvedValue({ items: [row(1)] });
    await import("../src/main.js");
    expect(pages().map((p) => p.properties.URL.url)).toEqual([row(1).url]);
    expect(quality(source)).toMatchObject({
      status: "partial",
      reason: "http_503",
      child: { calls: source === "jobs.cz" ? 4 : 2, failed: 1 },
    });
    expect(JSON.stringify(io.warn.mock.calls)).not.toContain("private-marker");
  },
);
test("rejects malformed source arrays with a safe field error", async () => {
  selection(["jobs.cz"], { sources: [null] });
  await expect(import("../src/main.js")).rejects.toThrow(/sources/);
  expect(io.request).not.toHaveBeenCalled();
});

test("LinkedIn searches later terms despite an earlier raw cap and reports rejected or known offers", async () => {
  selection(["linkedin.com"], {
    searchQueries: ["data", "sql"],
    maxItemsPerSource: 1,
    excludeKeywords: ["senior"],
  });
  const known = row(10);
  io.call.mockImplementation(async (_actor, params) => ({
    defaultDatasetId: params.titles[0],
    status: "SUCCEEDED",
  }));
  io.items.mockImplementation(async (id) => ({
    items:
      id === "data"
        ? [{ ...row(1), title: "Senior Data Engineer" }, known, known]
        : [row(3)],
  }));
  io.request.mockImplementation(async (url) =>
    String(url).endsWith("/query")
      ? Response.json({
          results: [
            {
              id: "2a3b4c5d-0000-4000-8000-000000000001",
              properties: { URL: { url: known.url } },
            },
          ],
          has_more: false,
        })
      : Response.json({}),
  );
  await import("../src/main.js");
  expect(io.call.mock.calls.map(([, p]) => p.titles[0])).toEqual([
    "data",
    "sql",
  ]);
  expect(io.data.mock.calls[0][0].map((r) => r.url)).toEqual([row(3).url]);
  expect(quality("linkedin.com")).toMatchObject({
    filteredOut: 1,
    duplicates: 1,
    matched: 1,
    child: { calls: 2 },
  });
});

test("one separate backfill slot does not consume the one new offer slot", async () => {
  selection(["profesia.cz"], {
    descriptionBackfill: true,
    maxItemsPerSource: 1,
  });
  const known = [row(1), row(2)];
  const pageIds = [
    "2a3b4c5d-0000-4000-8000-000000000001",
    "2a3b4c5d-0000-4000-8000-000000000002",
  ];
  io.call.mockResolvedValue({
    defaultDatasetId: "fixture",
    status: "SUCCEEDED",
  });
  io.items.mockResolvedValue({ items: [...known, row(3), row(4)] });
  const checked: string[] = [];
  io.request.mockImplementation(async (url) => {
    const u = String(url);
    if (u.endsWith("/query"))
      return Response.json({
        results: known.map((r, i) => ({
          id: pageIds[i],
          properties: { URL: { url: r.url } },
        })),
        has_more: false,
      });
    if (u.includes("/blocks/") && u.endsWith("?page_size=100")) {
      checked.push(u);
      return Response.json({
        results: [
          {
            type: "paragraph",
            paragraph: {
              rich_text: [
                { type: "text", text: { content: "Manual text must stay" } },
              ],
            },
          },
        ],
        has_more: false,
      });
    }
    return Response.json({});
  });
  await import("../src/main.js");
  expect(checked).toHaveLength(1);
  expect(io.data.mock.calls[0][0].map((r) => r.url)).toEqual([row(3).url]);
  expect(quality("profesia.cz")).toMatchObject({
    matched: 1,
    backfillCandidates: 1,
  });
});

test("per-source cap takes a turn from each relevant search before a second offer from one search", async () => {
  selection(["profesia.cz"], {
    searchQueries: ["data", "sql"],
    maxItemsPerSource: 2,
  });
  io.call.mockImplementation(async (_actor, p) => ({
    defaultDatasetId: p.searchQuery,
    status: "SUCCEEDED",
  }));
  io.items.mockImplementation(async (id) => ({
    items: id === "data" ? [row(1), row(2)] : [row(3), row(4)],
  }));
  await import("../src/main.js");
  expect(io.data.mock.calls[0][0].map((r) => r.url)).toEqual([
    row(1).url,
    row(3).url,
  ]);
});
