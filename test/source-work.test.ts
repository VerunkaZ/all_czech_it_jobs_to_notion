import { afterEach, beforeEach, expect, test, vi } from "vitest";

const io = vi.hoisted(() => ({
  input: vi.fn(),
  data: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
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
    pushData: io.data,
    call: io.call,
    getValue: vi.fn(),
    setValue: vi.fn(),
    apifyClient: { dataset: () => ({ listItems: io.items }) },
  },
  log: { info: io.info, warning: io.warning },
}));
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

let clock = 0;
beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("NOTION_TOKEN", undefined);
  vi.stubEnv("notion_database_id", undefined);
  vi.stubGlobal("fetch", io.request);
  clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  let time = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => (time += 1000));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function record(prefix: string) {
  const lines = io.info.mock.calls
    .map(([line]) => line)
    .filter((line) => line.startsWith(prefix));
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0].slice(prefix.length));
}
const quality = (source: string) => record("SOURCE_QUALITY " + source + ": ");
const input = (sources: string[], searchQueries = ["data"]) =>
  io.input.mockReturnValue({
    sources,
    searchQueries,
    cities: ["Brno"],
    groupDataBi: true,
    maxItemsPerSource: 3,
  });

test("child cost coverage distinguishes missing prices from free runs and counts failures", async () => {
  input(
    ["jobs.cz", "profesia.cz", "startupjobs.cz"],
    ["data", "python", "sql"],
  );
  io.items.mockResolvedValue({ items: [] });
  io.call.mockImplementation(async () => {
    clock += 7;
    const n = io.call.mock.calls.length;
    if (n === 4) throw Error("HTTP 503");
    return {
      defaultDatasetId: "fixture",
      usageTotalUsd: [0.125, null, 0.25, null, 0][n - 1],
    };
  });
  await import("../src/main.js");
  expect(io.call).toHaveBeenCalledTimes(5);
  expect(io.items).toHaveBeenCalledTimes(4);
  expect(io.request).not.toHaveBeenCalled();
  expect(quality("jobs.cz")).toMatchObject({
    collectionMs: 21,
    listingRequests: 0,
    detailRequests: 0,
    child: { calls: 3, priced: 2, reportedUsd: 0.375 },
  });
  expect(quality("profesia.cz")).toMatchObject({
    status: "failed",
    collectionMs: 7,
    child: { calls: 1, priced: 0, reportedUsd: null },
  });
  expect(quality("startupjobs.cz").child).toEqual({
    calls: 1,
    priced: 1,
    reportedUsd: 0,
  });
});

test("a failed source request is counted and never charged to a later source", async () => {
  input(["cocuma.cz", "jobsik.cz"]);
  io.request.mockImplementation(async () => {
    clock += 4;
    return new Response("", {
      status: io.request.mock.calls.length === 1 ? 503 : 200,
    });
  });
  await import("../src/main.js");
  expect(io.request).toHaveBeenCalledTimes(2);
  expect(quality("jobsik.cz")).toMatchObject({
    status: "failed",
    collectionMs: 4,
    listingRequests: 1,
  });
  expect(quality("cocuma.cz")).toMatchObject({
    status: "ok",
    collectionMs: 4,
    listingRequests: 1,
  });
});

test("counts native redirects and separates lookup, failed writes and cards with and without text", async () => {
  input(["itjobs.cz", "jobs.cz"]);
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  io.call.mockResolvedValue({ defaultDatasetId: "fixture" });
  io.items.mockResolvedValue({
    items: [
      { url: "https://example.invalid/job/1", title: "Data Engineer" },
      {
        url: "https://example.invalid/job/2",
        title: "Data Analyst",
        description_text: "Fixture body",
      },
    ],
  });
  const base = "https://www.itjobs.cz/cz/volna-mista-v-it/";
  const pages: any[] = [];
  io.request.mockImplementation(async (arg, init) => {
    const url = String(arg);
    if (url.endsWith("/query")) {
      clock += 9;
      return Response.json({ results: [], has_more: false });
    }
    if (url.endsWith("/pages")) {
      clock += 11;
      pages.push(JSON.parse(init.body));
      return Response.json({}, { status: pages.length === 2 ? 400 : 200 });
    }
    clock += 5;
    if (url.endsWith("/rss/"))
      return new Response(
        "<rss><channel><title>ITjobs.cz</title><item><title>Data Analyst</title><guid>4</guid><link>" +
          base +
          "4/</link></item></channel></rss>",
        { headers: { "content-type": "application/rss+xml" } },
      );
    if (url === base + "4/") return Response.redirect(base + "4-data/", 302);
    return new Response(
      '<div id="job-refnum"><strong>4</strong></div><h1><span>Data Analyst</span></h1>' +
        ["Popis", "Požadavky", "Nabídka"]
          .map(
            (h) =>
              '<div class="job-texts"><h2>' +
              h +
              "</h2><p>Fixture body</p></div>",
          )
          .join("") +
        '<table class="nostyle"><tr><td>Lokalita</td><td>Brno</td></tr></table>',
      { headers: { "content-type": "text/html" } },
    );
  });
  await import("../src/main.js");
  expect(pages).toHaveLength(3);
  expect(pages[0].children).toBeUndefined();
  expect(
    pages[2].children[0].toggle.children[0].paragraph.rich_text[0].text.content,
  ).toContain("Nabídka");
  expect(io.detail).not.toHaveBeenCalled();
  expect(JSON.stringify(io.data.mock.calls)).not.toContain("Fixture body");
  expect(quality("itjobs.cz")).toMatchObject({
    collectionMs: 15,
    listingRequests: 1,
    detailRequests: 2,
    notionMs: 11,
    written: 1,
    writtenWithText: 1,
    writtenWithoutText: 0,
  });
  expect(quality("jobs.cz")).toMatchObject({
    detailRequests: 0,
    notionMs: 22,
    written: 1,
    writtenWithText: 0,
    writtenWithoutText: 1,
  });
  expect(record("RUN_TIMING ")).toMatchObject({
    notionLookupMs: 9,
    notionWriteMs: 33,
    enrichmentMs: 0,
  });
  expect(JSON.stringify(io.info.mock.calls)).not.toContain("Fixture body");
});

test("shared detail attempts are attributed to the originating source, including a failed redirect target", async () => {
  const { EventEmitter } = await import("node:events");
  input(["jobs.cz", "startupjobs.cz"]);
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  io.call.mockResolvedValue({ defaultDatasetId: "fixture" });
  io.items
    .mockResolvedValueOnce({
      items: [{ url: "https://www.jobs.cz/rpd/123/", title: "Data Analyst" }],
    })
    .mockResolvedValueOnce({
      items: [{ url: "https://example.com/role/456", title: "Data Analyst" }],
    });
  io.request
    .mockResolvedValueOnce(Response.json({ results: [], has_more: false }))
    .mockImplementation(async () => Response.json({}));
  io.detail.mockImplementation((url, _options, callback) => {
    const req = new EventEmitter();
    return Object.assign(req, {
      end() {
        clock += 6;
        const redirect = url.hostname === "www.jobs.cz";
        callback({
          statusCode: redirect ? 302 : 403,
          headers: { location: "https://careers.example.com/jobs/123" },
          destroy() {},
        });
      },
    });
  });
  await import("../src/main.js");
  expect(io.detail).toHaveBeenCalledTimes(3);
  expect(quality("jobs.cz").detailRequests).toBe(2);
  expect(quality("startupjobs.cz").detailRequests).toBe(1);
  expect(record("RUN_TIMING ").enrichmentMs).toBe(18);
});
