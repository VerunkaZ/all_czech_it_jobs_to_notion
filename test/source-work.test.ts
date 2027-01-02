import { withDatabaseSchema } from "./notion-schema-fixture.js";
import type { DatasetRow, PageBody } from "./notion-fixture-types.js";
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
  vi.stubGlobal("fetch", withDatabaseSchema(io.request));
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
  const prices = new Map([
    ["data", 0.125],
    ["python", null],
    ["sql", 0.25],
  ]);
  io.call.mockImplementation(async (_actor, params) => {
    // Both first calls take seven wall-clock milliseconds in parallel.
    await Promise.resolve();
    if (params.searchQuery) throw Error("HTTP 503");
    if (params.results_wanted) clock += 7;
    return {
      defaultDatasetId: "fixture",
      usageTotalUsd: params.searchQueries ? 0 : prices.get(params.keyword),
    };
  });
  await import("../src/main.js");
  expect(io.call).toHaveBeenCalledTimes(8);
  expect(io.items).toHaveBeenCalledTimes(7);
  expect(io.request).not.toHaveBeenCalled();
  expect(quality("jobs.cz")).toMatchObject({
    collectionMs: 42,
    listingRequests: 0,
    detailRequests: 0,
    child: { calls: 6, priced: 4, reportedUsd: 0.75 },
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
  io.request.mockImplementation(async (url) => {
    await Promise.resolve();
    clock = 4;
    return new Response("", {
      status: new URL(url).hostname.endsWith("jobsik.cz") ? 503 : 200,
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
  const pages: PageBody[] = [];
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
    pages[2].children![0].toggle.children[0].paragraph.rich_text[0].text
      .content,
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

test.each(["itjobs.cz", "manpowerit.cz"])(
  "%s reads only viable details and preserves opt-in backfill",
  async (source) => {
    const it = source === "itjobs.cz";
    const base = it
      ? "https://www.itjobs.cz/cz/volna-mista-v-it/"
      : "https://www.manpowerit.cz/hledam-praci/";
    const listing = it ? "https://www.itjobs.cz/cz/rss/" : base;
    const url = (id: number) =>
      base + (it ? id + "/" : "detail-pozice/?id_position=" + id);
    const title = (id: number) =>
      id === 1
        ? "Sales Assistant"
        : id === 2
          ? "Senior Data Engineer"
          : "Data Engineer";
    const ids = [1, 2, 3, 4, 5, 6, 7, 8];
    const feed = it
      ? "<rss><channel><title>ITjobs.cz</title>" +
        ids
          .map(
            (n) =>
              "<item><title>" +
              title(n) +
              "</title><link>" +
              url(n) +
              "</link><guid>" +
              n +
              "</guid></item>",
          )
          .join("") +
        "</channel></rss>"
      : "<main><article><p>Nalezeno 8 pracovních nabídek</p>" +
        ids
          .map(
            (n) =>
              '<div class="vacancies-list-item"><h2><a href="' +
              url(n) +
              '">' +
              title(n) +
              "</a></h2></div>",
          )
          .join("") +
        "</article></main>";
    const page = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    vi.stubEnv("NOTION_TOKEN", "synthetic");
    vi.stubEnv("notion_database_id", "fixture");
    const details: number[] = [];
    const cards: string[] = [];
    const checks: string[] = [];
    const { Actor } = await import("apify");
    vi.mocked(Actor.getValue).mockResolvedValue([source + ":4"]);
    io.request.mockImplementation(async (arg, init) => {
      const address = String(arg);
      if (address.endsWith("/query"))
        return Response.json({
          results: [{ id: page, properties: { URL: { url: url(3) } } }],
          has_more: false,
        });
      if (address.endsWith("/pages")) {
        cards.push(JSON.parse(init.body).properties.URL.url);
        return Response.json({});
      }
      if (address.includes("/blocks/")) {
        checks.push(init.method);
        return Response.json({
          results: [{ type: "paragraph" }],
          has_more: false,
        });
      }
      if (address === listing)
        return new Response(feed, {
          headers: { "content-type": it ? "application/rss+xml" : "text/html" },
        });
      const n = ids.find((i) => address === url(i))!;
      details.push(n);
      const city = n === 5 ? "Praha" : "Brno";
      const body = it
        ? '<div id="job-refnum"><strong>' +
          n +
          "</strong></div><h1><span>" +
          title(n) +
          "</span></h1>" +
          ["Popis", "Požadavky", "Nabídka"]
            .map(
              (h) =>
                '<div class="job-texts"><h2>' + h + "</h2><p>SQL</p></div>",
            )
            .join("") +
          '<table class="nostyle"><tr><td>Lokalita</td><td>' +
          city +
          "</td></tr></table>"
        : '<main><article><h2 class="profile-title">' +
          title(n) +
          '</h2><p class="profile-reference"><a href="/hledam-praci/reakce/?id_position=' +
          n +
          '">Apply</a></p>' +
          '<div class="profile-responsibilities"><p>SQL</p></div><div class="profile-location-wrapper"><li>' +
          city +
          "</li></div></article></main>";
      return new Response(body, { headers: { "content-type": "text/html" } });
    });
    const selection = {
      sources: [source],
      cities: ["Brno"],
      groupDataBi: true,
      excludeKeywords: ["senior"],
      maxItemsPerSource: 3,
    };
    io.input.mockReturnValue(selection);
    await import("../src/main.js");
    expect(details).toEqual([5, 6, 7, 8]);
    expect(quality(source).detailRequests).toBe(4);
    expect(cards).toEqual([6, 7, 8].map(url));
    expect(checks).toEqual([]);

    vi.resetModules();
    details.length = 0;
    io.input.mockReturnValue({ ...selection, descriptionBackfill: true });
    await import("../src/main.js");
    expect(details).toContain(3);
    expect(checks).toEqual(["GET"]);
    expect(cards).not.toContain(url(3));
  },
);

test("duplicate query and city entries do not repeat child searches or listing reads", async () => {
  io.input.mockReturnValue({
    sources: [
      "jobs.cz",
      "profesia.cz",
      "startupjobs.cz",
      "glassdoor.com",
      "cocuma.cz",
    ],
    searchQueries: ["data", "sql", "data"],
    cities: ["Brno", "Praha", "Brno"],
    groupDataBi: true,
  });
  io.items.mockResolvedValue({ items: [] });
  io.call.mockResolvedValue({ defaultDatasetId: "fixture" });
  io.request.mockImplementation(async () => new Response(""));
  await import("../src/main.js");
  const inputs = io.call.mock.calls.map(([, params]) => params);
  expect
    .soft(inputs.filter((p) => p.results_wanted).map((p) => p.keyword))
    .toEqual(["data", "sql", "data", "sql", "data", "sql"]);
  expect
    .soft(inputs.filter((p) => p.searchQuery).map((p) => p.searchQuery))
    .toEqual(["data", "sql"]);
  expect
    .soft(inputs.find((p) => p.searchQueries).searchQueries)
    .toEqual(["data", "sql"]);
  expect
    .soft(inputs.filter((p) => p.keywords).map((p) => [p.keywords, p.location]))
    .toEqual([
      ["data", "Brno"],
      ["data", "Prague"],
      ["sql", "Brno"],
      ["sql", "Prague"],
    ]);
  expect.soft(quality("cocuma.cz").listingRequests).toBe(2);
  expect(io.data).not.toHaveBeenCalled();
});

test("Cooljobs applies the title filter before allocating a single detail slot", async () => {
  io.input.mockReturnValue({
    sources: ["cooljobs.eu"],
    cities: ["Brno"],
    groupDataBi: true,
    maxItemsPerSource: 1,
  });
  const card = (n: number, title: string) =>
    '<content class="feed_item" data-code="p' +
    n +
    '"><h1>' +
    title +
    '</h1><a href="/cz/job/' +
    n +
    '">Detail</a></content>';
  io.request.mockImplementation(async (arg) => {
    const url = String(arg);
    const html = url.endsWith("/cz")
      ? card(1, "Sales assistant") + card(2, "Data Engineer")
      : '<h1>Data Engineer (2)</h1><div class="field"><label>Místo</label><div>Brno</div></div>';
    return new Response(html, { headers: { "content-type": "text/html" } });
  });
  await import("../src/main.js");
  expect(io.request.mock.calls.map(([url]) => url)).toEqual([
    "https://www.cooljobs.eu/cz",
    "https://www.cooljobs.eu/cz/job/2",
  ]);
  expect(io.data.mock.calls[0][0].map((row: DatasetRow) => row.url)).toEqual([
    "https://www.cooljobs.eu/2",
  ]);
});

test("Jobstack reports an unavailable listing instead of a successful empty search", async () => {
  input(["jobstack.it"], ["python"]);
  io.request.mockResolvedValue(new Response("", { status: 503 }));
  await import("../src/main.js");
  expect(quality("jobstack.it")).toMatchObject({
    status: "failed",
    returned: 0,
    reason: "http_503",
  });
  expect(io.data).not.toHaveBeenCalled();
});

test("Jobstack retains page one and reports incomplete coverage when page two fails", async () => {
  input(["jobstack.it"], ["data engineer"]);
  io.request
    .mockResolvedValueOnce(
      new Response('<a href="/it-job/data-engineer/123">Data Engineer</a>'),
    )
    .mockRejectedValueOnce(
      new DOMException("private-request-marker", "TimeoutError"),
    );
  await import("../src/main.js");
  expect(io.data.mock.calls[0][0][0].url).toBe(
    "https://www.jobstack.it/it-job/data-engineer/123",
  );
  expect(quality("jobstack.it")).toMatchObject({
    status: "partial",
    reason: "timeout",
    matched: 1,
  });
  expect(JSON.stringify(io.warning.mock.calls)).not.toContain(
    "private-request-marker",
  );
});

test("distinguishes a valid empty response, missing configuration and a changed response shape", async () => {
  input(["getjob.cz", "itjobs.cz", "cz.jooble.org"]);
  vi.stubEnv("JOOBLE_API_KEY", undefined);
  io.request.mockImplementation(async (url) =>
    String(url).endsWith("/rss/")
      ? new Response("<rss><changed/></rss>", {
          headers: { "content-type": "application/rss+xml" },
        })
      : Response.json({ nabidky: [], ma_dalsi: false }),
  );
  await import("../src/main.js");
  expect(quality("getjob.cz")).toMatchObject({ status: "ok", returned: 0 });
  expect(quality("getjob.cz")).not.toHaveProperty("reason");
  expect(quality("itjobs.cz")).toMatchObject({
    status: "failed",
    reason: "unexpected_format",
  });
  expect(quality("cz.jooble.org")).toMatchObject({
    status: "failed",
    reason: "missing_configuration",
    listingRequests: 0,
  });
});

test.each(["lever.co", "greenhouse.io"])(
  "%s keeps healthy boards and never logs an exception body",
  async (source) => {
    const boards = ["broken", "healthy"].map((id) => ({
      site: id,
      token: id,
      region: "global",
      company: "Fixture",
    }));
    io.input.mockReturnValue({
      sources: [source],
      groupDataBi: true,
      leverBoards: boards,
      greenhouseBoards: boards,
    });
    io.request.mockImplementation(async (url) => {
      if (String(url).includes("broken"))
        throw TypeError("fetch failed private-request-marker");
      return Response.json(
        source === "lever.co" ? [] : { jobs: [], meta: { total: 0 } },
      );
    });
    await import("../src/main.js");
    expect(io.request).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(io.warning.mock.calls)).not.toContain(
      "private-request-marker",
    );
    expect(quality(source)).toMatchObject({
      status: "partial",
      reason: "request_failed",
      returned: 0,
    });
  },
);

test("Notion rejects and interrupted requests log no payload, job title or raw exception", async () => {
  input(["startupjobs.cz"]);
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  io.call.mockResolvedValue({ defaultDatasetId: "fixture" });
  io.items.mockResolvedValue({
    items: [1, 2].map((n) => ({
      title: "Data Engineer private-title-marker",
      url: "https://example.invalid/job/" + n,
      description_text: "Body",
    })),
  });
  io.request
    .mockResolvedValueOnce(Response.json({ results: [], has_more: false }))
    .mockResolvedValueOnce(
      new Response("private-response-marker", { status: 400 }),
    )
    .mockRejectedValueOnce(new Error("private-request-marker"));
  await import("../src/main.js");
  expect(quality("startupjobs.cz").written).toBe(0);
  const warnings = JSON.stringify(io.warning.mock.calls);
  expect(warnings).toContain("400");
  expect(warnings).not.toContain("private-");
});

test("a failed URL lookup stops collection without exposing the response body", async () => {
  input(["startupjobs.cz"]);
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  io.request.mockResolvedValue(
    new Response("private-response-marker", { status: 403 }),
  );
  await expect(import("../src/main.js")).rejects.toThrow(
    /^Notion database query failed: 403$/,
  );
  expect(io.call).not.toHaveBeenCalled();
});

test("shared detail failure does not expose raw errors or listing titles", async () => {
  input(["jobs.cz"]);
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  io.call.mockResolvedValue({ defaultDatasetId: "fixture" });
  io.items.mockResolvedValue({
    items: [
      {
        title: "Data Engineer private-title-marker",
        url: "https://www.jobs.cz/rpd/123/",
      },
    ],
  });
  io.request
    .mockResolvedValueOnce(Response.json({ results: [], has_more: false }))
    .mockResolvedValueOnce(Response.json({}));
  io.detail.mockImplementation(() => {
    throw TypeError("fetch failed private-request-marker");
  });
  await import("../src/main.js");
  expect(quality("jobs.cz").writtenWithoutText).toBe(1);
  expect(JSON.stringify(io.warning.mock.calls)).not.toContain("private-");
  expect(JSON.stringify(io.warning.mock.calls)).toContain("request_failed");
});

test("a Notion lookup connection error stops before any source and omits the original exception", async () => {
  input(["jobs.cz"]);
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  io.request.mockRejectedValue(
    new DOMException("private-request-marker", "TimeoutError"),
  );
  await expect(import("../src/main.js")).rejects.toThrow(
    /^Notion database query failed: timeout$/,
  );
  expect(io.call).not.toHaveBeenCalled();
});

const role = "Data Engineer";
const heading = "<h1>Data Engineer</h1>";
const sections =
  "<p>Build pipelines.</p><h2>Requirements</h2><p>SQL</p><h2>Benefits</h2><p>Training</p>";
const expectedText = "Build pipelines.\nRequirements\nSQL\nBenefits\nTraining";
const vacancy = "https://www.jobs.cz/rpd/42/";
const marked = (body: string) =>
  heading + '<section id="job-description">' + body + "</section>";

async function descriptionRun(
  responses: Array<string | number | Error | { location: string }>,
  fields = {},
) {
  const { EventEmitter } = await import("node:events");
  input(["jobs.cz"]);
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  io.call.mockResolvedValue({ defaultDatasetId: "fixture" });
  io.items.mockResolvedValue({
    items: [{ title: role, location: "Brno", url: vacancy, ...fields }],
  });
  const pages: PageBody[] = [];
  io.request.mockImplementation(async (arg, init) => {
    if (arg.endsWith("/query"))
      return Response.json({ results: [], has_more: false });
    if (!arg.endsWith("/pages")) throw Error("Unexpected request");
    pages.push(JSON.parse(init.body));
    return Response.json({});
  });
  io.detail.mockImplementation((_url, _options, callback) => {
    const req = new EventEmitter();
    return Object.assign(req, {
      end() {
        const fixture = responses.shift();
        if (fixture instanceof Error) {
          req.emit("error", fixture);
          return;
        }
        if (fixture === undefined) throw Error("Unexpected request");
        const redirect = typeof fixture === "object" ? fixture : null;
        const status = typeof fixture === "number" ? fixture : 200;
        const res = Object.assign(new EventEmitter(), {
          statusCode: redirect ? 302 : status,
          headers: { "content-type": "text/html", ...redirect },
          destroy() {
            res.emit("aborted");
          },
        });
        callback(res);
        if (typeof fixture === "string") res.emit("data", Buffer.from(fixture));
        res.emit("end");
      },
    });
  });
  const expectedRequests = responses.length;
  await import("../src/main.js");
  expect(io.detail).toHaveBeenCalledTimes(expectedRequests);
  expect(pages).toHaveLength(1);
  expect(pages[0].properties.URL.url).toBe(vacancy);
  expect(Object.keys(pages[0].properties).sort()).toEqual([
    "Company",
    "Location",
    "Name",
    "Query",
    "Salary",
    "Scraped",
    "Source",
    "URL",
  ]);
  const metadata = io.data.mock.calls[0][0][0];
  expect(metadata.url).toBe(vacancy);
  expect(metadata).not.toHaveProperty("descriptionText");
  expect(metadata).not.toHaveProperty("descriptionIssue");
  expect(
    JSON.stringify([io.info.mock.calls, io.warning.mock.calls, metadata]),
  ).not.toMatch(/Training|private-fixture/);
  return pages[0];
}

test.each([
  ["unrecognized vacancy markup", "missing", [heading], {}],
  [
    "source preview flag",
    "truncated",
    [heading],
    { description_text: "private-fixture", descriptionTruncated: true },
  ],
  [
    "source ellipsis",
    "truncated",
    [heading],
    { description_text: "private-fixture..." },
  ],
  ["visible preview", "truncated", [marked("private-fixture…")], {}],
  [
    "structured preview",
    "truncated",
    [
      '<script type="application/ld+json">{"@type":"JobPosting","title":"Data Engineer","description":"private-fixture..."}</script>',
    ],
    {},
  ],
  ["page above the byte limit", "too_large", ["á".repeat(1_000_001)], {}],
  ["HTTP failure", "fetch_failed", [503], {}],
  ["connection error", "fetch_failed", [new Error("private-fixture")], {}],
  [
    "refused employer detail",
    "fetch_failed",
    [
      heading +
        '<a href="https://careers.example.com/jobs/42">Original job posting</a>',
      403,
    ],
    {},
  ],
] as const)(
  "reports %s without writing partial text",
  async (_case, reason, responses, fields) => {
    const page = await descriptionRun([...responses], fields);
    expect(page.children).toBeUndefined();
    expect(quality("jobs.cz")).toMatchObject({
      written: 1,
      writtenWithoutText: 1,
    });
    if (_case === "refused employer detail")
      expect(record("NOTION_DESCRIPTION ").refused).toBe(1);
    for (const key of [
      "DESCRIPTION_COVERAGE jobs.cz: ",
      "NOTION_DESCRIPTION ",
    ]) {
      expect(record(key)).toMatchObject({
        complete: 0,
        missing: 1,
        missingReasons: { [reason]: 1 },
      });
      expect(record(key).missingReasons).toEqual({ [reason]: 1 });
    }
  },
);

test("successful employer detail supersedes the preview and retains the original link", async () => {
  const page = await descriptionRun(
    [
      heading +
        '<a href="https://careers.example.com/jobs/42">Original job posting</a>',
      marked(sections),
    ],
    { description_text: "private-fixture..." },
  );
  const content = page.children![0].toggle.children;
  expect(content[0].paragraph.rich_text[0].text.content).toBe(expectedText);
  expect(content[1].paragraph.rich_text[1].text.link!.url).toBe(vacancy);
  expect(record("DESCRIPTION_COVERAGE jobs.cz: ")).toMatchObject({
    complete: 1,
    missing: 0,
    missingReasons: {},
  });
});

test("nested markup for the same vacancy text yields one full body", async () => {
  const page = await descriptionRun([
    marked('<div class="job-description-content">' + sections + "</div>"),
  ]);
  expect(
    page.children?.[0].toggle.children[0].paragraph.rich_text[0].text.content,
  ).toBe(expectedText);
});

test.each([
  [
    "hidden wrappers",
    heading +
      '<section id="job-description" hidden><div class="job-description-content">' +
      sections +
      "</div></section>",
  ],
  [
    "distinct siblings",
    marked(sections) + '<section id="jobDescriptionText">Unrelated</section>',
  ],
  [
    "different nested text",
    marked(
      'Unrelated<div class="job-description-content">' + sections + "</div>",
    ),
  ],
  [
    "wrong position",
    marked(
      '<div class="job-description-content">' + sections + "</div>",
    ).replace(role, "Sales Manager"),
  ],
  [
    "visible ellipsis",
    marked('<div class="job-description-content">private-fixture…</div>'),
  ],
])("rejects ambiguous or incomplete markup for %s", async (_label, html) => {
  const page = await descriptionRun([html]);
  expect(page.children).toBeUndefined();
});

test("a manual preview reports source truncation without a detail or write", async () => {
  io.input.mockReturnValue({
    indeedExport: [
      {
        url: "https://cz.indeed.com/viewjob?jk=0123456789abcdef",
        title: role,
        countryCode: "CZ",
        description_text: "private-fixture",
        descriptionTruncated: true,
      },
    ],
    groupDataBi: true,
  });
  await import("../src/main.js");
  expect(io.request).not.toHaveBeenCalled();
  expect(io.detail).not.toHaveBeenCalled();
  expect(io.data.mock.calls[0][0][0]).not.toHaveProperty("descriptionIssue");
  expect(record("DESCRIPTION_COVERAGE indeed.com: ")).toEqual({
    complete: 0,
    missing: 1,
    missingReasons: { truncated: 1 },
  });
});

const intro =
  '<script type="application/ld+json">' +
  JSON.stringify({
    "@type": "JobPosting",
    title: role,
    description: "Build pipelines.",
  }) +
  "</script>";

test("a structured introduction keeps the remaining sections from the same detail", async () => {
  const page = await descriptionRun([intro + marked(sections)]);
  const content = page.children![0].toggle.children;
  expect(content[0].paragraph.rich_text[0].text.content).toBe(expectedText);
  expect(content[1].paragraph.rich_text[1].text.link!.url).toBe(vacancy);
});

test.each([
  ["different title", marked(sections).replace(role, "Data Analyst")],
  ["unrelated text", marked("Different. " + sections)],
  ["partial word", marked("Build pipelines.extra")],
  ["hidden", "<div hidden>" + marked(sections) + "</div>"],
  [
    "hidden section",
    marked(sections).replace("<section", '<section style="display: none"'),
  ],
  [
    "hidden suffix",
    marked(
      '<p>Build pipelines.</p><div style="visibility: hidden">Other</div>',
    ),
  ],
  ["same title twice", heading + marked(sections)],
  ["hidden title", marked(sections).replace("<h1>", "<h1 hidden>")],
  ["another role", "<h1>Data Analyst</h1>" + marked(sections)],
  ["two descriptions", marked(sections) + marked(sections)],
  ["preview", marked(sections + "…")],
  [
    "ambiguous wrapper",
    marked('<div class="job-description-content">' + sections + "</div>Other"),
  ],
])("a structured introduction is unchanged for %s", async (_reason, html) => {
  const page = await descriptionRun([intro + html]);
  expect(
    page.children?.[0].toggle.children[0].paragraph.rich_text[0].text.content,
  ).toBe("Build pipelines.");
});

test.each(["FAILED", "TIMED-OUT", "ABORTED"])(
  "an empty dataset after a %s child run is a source failure",
  async (status) => {
    input(["glassdoor.com"], ["data", "sql"]);
    io.call.mockResolvedValue({
      defaultDatasetId: "empty",
      status,
      statusMessage: "private diagnostic marker",
      usageTotalUsd: 0.125,
    });
    io.items.mockResolvedValue({ items: [] });
    await import("../src/main.js");
    expect(quality("glassdoor.com")).toMatchObject({
      status: "failed",
      reason: "child_failed",
      returned: 0,
      child: { calls: 2, failed: 2, priced: 2, reportedUsd: 0.25 },
    });
    expect(io.data).not.toHaveBeenCalled();
    expect(
      JSON.stringify([io.info.mock.calls, io.warning.mock.calls]),
    ).not.toContain("private diagnostic marker");
  },
);

test("a successful empty child search remains distinguishable from a failed search", async () => {
  input(["glassdoor.com"]);
  io.call.mockResolvedValue({ defaultDatasetId: "empty", status: "SUCCEEDED" });
  io.items.mockResolvedValue({ items: [] });
  await import("../src/main.js");
  expect(quality("glassdoor.com")).toMatchObject({ status: "ok", returned: 0 });
});

test.each([
  ["SUCCEEDED", 1],
  ["FAILED", 2],
] as const)(
  "keep a failed child’s valid offer and report partial coverage when the next run is %s",
  async (status, failed) => {
    input(["glassdoor.com"], ["data", "sql"]);
    io.call
      .mockResolvedValueOnce({ defaultDatasetId: "partial", status: "FAILED" })
      .mockResolvedValueOnce({ defaultDatasetId: "empty", status });
    const url = "https://www.glassdoor.com/job-listing/fixture-123";
    io.items
      .mockResolvedValueOnce({
        items: [
          { jobTitle: "Data Engineer", jobUrl: url, locationName: "Brno" },
        ],
      })
      .mockResolvedValueOnce({ items: [] });
    await import("../src/main.js");
    expect(io.data.mock.calls[0][0][0].url).toBe(url);
    expect(quality("glassdoor.com")).toMatchObject({
      status: "partial",
      reason: "child_failed",
      returned: 1,
      child: { calls: 2, failed },
    });
  },
);

test.each([
  [
    "a Jobs.cz detail with a structured introduction",
    intro +
      heading +
      '<h2 class="JobDescriptionHeading">Náplň práce</h2><div class="RichContent">' +
      sections +
      "</div>",
  ],
  [
    "a nested body and a structured introduction",
    intro +
      marked('<div class="job-description-content">' + sections + "</div>"),
  ],
  [
    "a JSON-LD script with a charset",
    '<script type="application/ld+json; charset=UTF-8">' +
      JSON.stringify({
        "@type": "JobPosting",
        title: role,
        description: sections,
      }) +
      "</script>",
  ],
])("delivers all sections once for %s", async (_label, html) => {
  const page = await descriptionRun([html]);
  const children = page.children?.[0].toggle.children;
  expect(children?.[0].paragraph.rich_text[0].text.content).toBe(expectedText);
  expect(children?.[1].paragraph.rich_text[1].text.link?.url).toBe(vacancy);
  expect(quality("jobs.cz").writtenWithText).toBe(1);
});

test.each([
  ["hidden", '<div class="RichContent" hidden>' + sections + "</div>"],
  ["unrelated", '<div class="RichContent">Another employer</div>'],
  ["truncated", '<div class="RichContent">' + sections + "…</div>"],
  [
    "ambiguous",
    '<div class="RichContent">' +
      sections +
      '</div><div class="JobDescriptionHeading"></div><div class="RichContent">' +
      sections +
      "</div>",
  ],
])(
  "does not extend an introduction with %s Jobs.cz content",
  async (_label, detail) => {
    const page = await descriptionRun([
      intro +
        heading +
        '<h2 class="JobDescriptionHeading">Náplň práce</h2>' +
        detail,
    ]);
    expect(
      page.children?.[0].toggle.children[0].paragraph.rich_text[0].text.content,
    ).toBe("Build pipelines.");
  },
);

test("a non-JSON-LD script cannot supply a job description", async () => {
  const page = await descriptionRun([
    intro.replace("application/ld+json", "application/ld+json-other"),
  ]);
  expect(page.children).toBeUndefined();
});

test.each([
  { cities: undefined, expected: "Praha", other: "Brno" },
  { cities: ["Brno"], expected: "Brno", other: "Praha" },
])(
  "Jobstack filters logo-free cards before the cap for $expected",
  async ({ cities, expected, other }) => {
    io.input.mockReturnValue({
      sources: ["jobstack.it"],
      searchQueries: ["data engineer"],
      cities,
      groupDataBi: true,
      maxItemsPerSource: 1,
    });
    vi.stubEnv("NOTION_TOKEN", "synthetic");
    vi.stubEnv("notion_database_id", "fixture");
    const pages: PageBody[] = [];
    const cards = `
    <a href="/it-job/data-engineer/11"><img alt="Data Engineer">Data Engineer Hybrid
      <span>Example a.s.</span> <span>${other}</span> 80 000 Kč / měsíc</a>
    <a href="/it-job/data-engineer/12">Data Engineer SQL Hybrid
      <span>Fixture s.r.o.</span> <span>${expected}</span> Navrhni si mzdu</a>`;
    io.request.mockImplementation(async (url, init) => {
      if (url.endsWith("/query"))
        return Response.json({ results: [], has_more: false });
      if (url.endsWith("/pages")) {
        pages.push(JSON.parse(init.body));
        return Response.json({});
      }
      if (url.startsWith("https://www.jobstack.it/it-jobs/"))
        return new Response(url.includes("?page=") ? "" : cards);
      throw Error("Unexpected request");
    });
    const { EventEmitter } = await import("node:events");
    io.detail.mockImplementation((_url, _options, callback) =>
      Object.assign(new EventEmitter(), {
        end() {
          const res = Object.assign(new EventEmitter(), {
            statusCode: 200,
            headers: { "content-type": "text/html" },
          });
          callback(res);
          res.emit(
            "data",
            Buffer.from(`<article id="jobpost" class="jobpost-2023">
        <h1 class="jobpost-h1-2023">Data Engineer</h1>
        <section class="jobpost-description-2023"><div class="wysiwyg-content"><p>Build pipelines.</p></div></section>
        <section class="jobpost-2023-requirements"><p>SQL required.</p></section>
      </article>`),
          );
          res.emit("end");
        },
      }),
    );
    await import("../src/main.js");
    const url = "https://www.jobstack.it/it-job/data-engineer/12";
    expect(io.data.mock.calls[0][0]).toMatchObject([
      { url, location: expected, company: "Fixture s.r.o." },
    ]);
    expect(io.data.mock.calls[0][0][0]).not.toHaveProperty("descriptionText");
    expect(io.detail).toHaveBeenCalledTimes(1);
    expect(pages).toHaveLength(1);
    expect(pages[0].properties.Location.rich_text[0].text.content).toBe(
      expected,
    );
    expect(pages[0].properties.URL.url).toBe(url);
    expect(JSON.stringify(pages[0].children)).toContain("SQL required.");
    expect(quality("jobstack.it").outsideCity).toBe(1);
  },
);

test("Jobstack keeps explicit workplaces independent of logo text and never infers one from tags", async () => {
  const { parseJobstackListing } = await import("../src/sources/jobstack.js");
  const rows = parseJobstackListing(
    `
    <a href="/it-job/data-engineer/1">Data Engineer SQL <span itemprop="addressLocality">Plzeň</span></a>
    <a href="/it-job/data-engineer/2">Data Engineer Hybrid Remote SQL Navrhni si mzdu</a>
    <a href="/it-job/data-engineer/3"><img alt="Fixture">Data Engineer Fixture Ostrava 60 000 Kč / měsíc</a>
    <a href="/it-job/data-engineer/4">Data Engineer Hybrid Firm s.r.o. Praha, Česko 60 000 Kč / měsíc</a>
    <a href="/it-job/data-engineer/5">Data Engineer <span>Firma a.s.</span> Navrhni si mzdu</a>
    <a href="/it-job/data-engineer/6">Data Engineer <span>Firma a.s.</span><span>České Budějovice</span><span>Navrhni si mzdu</span></a>
    <a href="/it-job/data-engineer/7">Data Engineer <span>Firma a.s.</span> Hybrid Remote Navrhni si mzdu</a>
    <a href="/it-job/data-engineer/8"><img alt="Fixture">Data Engineer Fixture Remote 60 000 Kč / měsíc</a>
    <a href="/it-job/data-engineer/9">Data Engineer <span>Firma a.s.</span> <span>Brno</span> <span>Praha</span> Navrhni si mzdu</a>`,
    "data engineer",
  );
  expect(rows.map((r) => r.location)).toEqual([
    "Plzeň",
    null,
    "Ostrava",
    "Praha, Česko",
    null,
    "České Budějovice",
    null,
    "Remote",
    "Brno Praha",
  ]);
});

test("Jobs.cz child details supply the workplace before filtering and the full text without a second fetch", async () => {
  io.input.mockReturnValue({
    sources: ["jobs.cz"],
    searchQueries: ["data", "data", "sql", "unused"],
    maxItemsPerSource: 1,
    groupDataBi: true,
  });
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  const pages: PageBody[] = [];
  io.request.mockImplementation(async (url, init) => {
    if (url.endsWith("/query"))
      return Response.json({ results: [], has_more: false });
    if (!url.endsWith("/pages")) throw Error("Unexpected request");
    pages.push(JSON.parse(init.body));
    return Response.json({});
  });
  const full = "Budujte datové sklady.\nPožadavky: SQL.\nBenefity: školení.";
  io.call.mockImplementation(async (_actor, { keyword, collectDetails }) => {
    const id = keyword === "data" ? "41" : "42";
    const listing = {
      job_id: id,
      title: "Data Engineer",
      url: "https://www.jobs.cz/rpd/" + id + "/",
      source: "jobs.cz",
      search_keyword: keyword,
    };
    const detail = {
      company: "Detail pozice | Fixture",
      location: id === "41" ? "Brno" : "Praha",
      description_text: full,
    };
    io.items.mockResolvedValueOnce({
      items: [collectDetails ? { ...listing, ...detail } : listing],
    });
    return { defaultDatasetId: id, status: "SUCCEEDED" };
  });
  await import("../src/main.js");
  expect(io.data.mock.calls[0][0]).toMatchObject([
    { url: vacancy, location: "Praha", company: "Fixture" },
  ]);
  expect(io.data.mock.calls[0][0][0]).not.toHaveProperty("descriptionText");
  expect(io.call.mock.calls.map(([, p]) => p)).toEqual(
    ["data", "sql"].map((keyword) => ({
      keyword,
      location: "Praha",
      results_wanted: 1,
      collectDetails: true,
    })),
  );
  expect(io.detail).not.toHaveBeenCalled();
  expect(pages).toHaveLength(1);
  const { properties, children } = pages[0];
  expect(properties.Location.rich_text[0].text.content).toBe("Praha");
  expect(properties.Company.rich_text[0].text.content).toBe("Fixture");
  expect(properties.URL.url).toBe(vacancy);
  expect(
    children?.[0].toggle.children[0].paragraph.rich_text[0].text.content,
  ).toBe(full);
  expect(
    children?.[0].toggle.children[1].paragraph.rich_text[1].text.link?.url,
  ).toBe(vacancy);
});

test("Atmoskop skips irrelevant native titles before fetching details", async () => {
  input(["atmoskop.cz"]);
  const link = "/nabidka-prace/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const card =
    '<article data-cy="job-opportunity-item"><a href="' +
    link +
    '" data-cy="job-opportunity-title">Accountant</a></article>';
  const headers = { "content-type": "text/html" };
  io.request.mockImplementation(async () => new Response(card, { headers }));
  await import("../src/main.js");
  expect(quality("atmoskop.cz")).toMatchObject({
    detailRequests: 0,
    screening: { excludedBeforeDetail: 1 },
  });
});

test("ITjobs preserves Windows-1250 text and the closing section", async () => {
  const itjobs = await import("../src/sources/itjobs.js");
  const url = "https://www.itjobs.cz/cz/volna-mista-v-it/1/";
  const html =
    '<meta charset="windows-1250"><h1><span>Data Analyst</span></h1>' +
    '<div id="job-refnum"><strong>1</strong></div>' +
    '<div class="job-texts"><h2>Popis</h2><p>SQL</p></div>' +
    '<div class="job-texts"><h2>Po\x9eadavky</h2><p>BI</p></div>' +
    '<div class="job-texts"><h2>Nab\xeddka</h2><p>Remote</p></div>' +
    '<div class="job-texts"><p>Send a CV.</p></div>' +
    '<table class="nostyle"><tr><td>Lokalita</td><td>Praha</td></tr></table>';
  io.request.mockResolvedValue(
    new Response(Buffer.from(html, "latin1"), {
      headers: { "content-type": "text/html" },
    }),
  );
  const page = await itjobs.readItjobs(url);
  const candidate = { id: "1", title: "Data Analyst", url };
  const offer = itjobs.parseItjobsDetail(page.body, candidate, page.url);
  expect(offer?.descriptionText).toContain("Požadavky");
  expect(offer?.descriptionText).toContain("Send a CV.");
});

test("LinkedIn accounts for child failures and reported cost", async () => {
  input(["linkedin.com"]);
  io.call.mockResolvedValue({
    status: "FAILED",
    defaultDatasetId: "fixture",
    usageTotalUsd: 0.02,
  });
  io.items.mockResolvedValue({ items: [] });
  await import("../src/main.js");
  expect(quality("linkedin.com")).toMatchObject({
    status: "failed",
    reason: "child_failed",
    child: { calls: 1, failed: 1, priced: 1, reportedUsd: 0.02 },
  });
});

test("Jooble distinguishes rejected API rows from empty search", async () => {
  input(["cz.jooble.org"]);
  vi.stubEnv("JOOBLE_API_KEY", "fixture");
  const link = "https://cz.jooble.org/job/1";
  const jobs = [
    { id: null, title: "Data Analyst", link },
    { id: 2, title: "", link },
    { id: 3, title: "Data Analyst", link: "https://example.org/" },
  ];
  io.request.mockResolvedValue(Response.json({ jobs }));
  await import("../src/main.js");
  expect(quality("cz.jooble.org")).toMatchObject({
    status: "partial",
    reason: "all_rows_rejected",
    apiRows: 3,
    screening: { invalidId: 1, missingTitle: 1, invalidLink: 1 },
  });
});

test.each([true, false])(
  "new and existing offers have independent caps (existing first: %s)",
  async (existingFirst) => {
    vi.stubEnv("NOTION_TOKEN", "synthetic");
    vi.stubEnv("notion_database_id", "fixture");
    vi.stubEnv("JOOBLE_API_KEY", "fixture");
    io.input.mockReturnValue({
      sources: ["cz.jooble.org"],
      searchQueries: ["data"],
      groupDataBi: true,
      maxItemsPerSource: 1,
      descriptionBackfill: true,
    });
    const jobs = [1, 2, 3, 4].map((id) => ({
      id,
      title: "Data Analyst",
      location: "Praha",
      link: "https://cz.jooble.org/job/" + id,
    }));
    const results = jobs.slice(0, 2).map(({ id, link }) => ({
      id: "2a3b4c5d-0000-4000-8000-00000000000" + id,
      properties: { URL: { url: link } },
    }));
    const pages: PageBody[] = [];
    io.request.mockImplementation(async (url, init) => {
      if (url.startsWith("https://cz.jooble.org/api/")) {
        const rows = existingFirst ? jobs : [...jobs].reverse();
        return Response.json({ jobs: rows });
      }
      if (url.endsWith("/query"))
        return Response.json({ results, has_more: false });
      if (url.endsWith("/pages")) {
        pages.push(JSON.parse(init.body));
        return Response.json({});
      }
      throw Error("Unexpected request");
    });
    await import("../src/main.js");
    const expected = jobs[existingFirst ? 2 : 3].link;
    expect(quality("cz.jooble.org")).toMatchObject({ kept: 2, matched: 1 });
    expect(io.data.mock.calls[0][0]).toMatchObject([{ url: expected }]);
    expect(pages.map((page) => page.properties.URL.url)).toEqual([expected]);
    expect(record("NOTION_BACKFILL ")).toEqual({ missing: 1 });
    expect(io.call).not.toHaveBeenCalled();
  },
);

test.each([
  ["core systems - Detail pozice | Fixture a.s.", "Fixture a.s."],
  ["Detail pozice | ...kde jinde.", null],
  ["Research - Data | Systems", "Research - Data | Systems"],
])("Jobs.cz normalizes company metadata from %s", async (company, expected) => {
  const page = await descriptionRun([], {
    company,
    description_text: "Complete fixture text",
  });
  const metadata = io.data.mock.calls[0][0][0];
  expect(metadata.company).toBe(expected);
  const names = page.properties.Company.rich_text;
  const values = names.map((part) => part.text.content);
  expect(values).toEqual(expected ? [expected] : []);
});

const employer = "https://careers.example.com/jobs/42";
test.each([
  ["/rpd/42/canonical/", employer],
  [employer, "/openings/42"],
])("Jobs.cz resolves a safe second redirect from %s", async (first, next) => {
  const detail = `<script type="application/ld+json">{
    "@type":"JobPosting","title":"Data Engineer","description":"Build data.",
    "hiringOrganization":{"name":"Fixture"},
    "jobLocation":{"address":{"addressLocality":"Brno"}}
  }</script>`;
  const page = await descriptionRun(
    [{ location: first }, { location: next }, detail],
    { description_text: "Preview...", location: null },
  );
  expect(page.properties.Company.rich_text[0].text.content).toBe("Fixture");
  expect(page.properties.Location.rich_text[0].text.content).toBe("Brno");
  expect(JSON.stringify(page.children)).toContain("Build data.");
  expect(JSON.stringify(page.children)).toContain(vacancy);
});

test.each([
  [employer, "https://unrelated.example.com/42"],
  [employer, "http://careers.example.com/jobs/42"],
  ["/canonical", "https://127.0.0.1/42"],
  ["/canonical", "https://www.linkedin.com/jobs/view/42"],
  ["/canonical", vacancy],
  ["/canonical", employer, "/third"],
])("Jobs.cz stops disallowed redirects: %s", async (...urls) => {
  const page = await descriptionRun(urls.map((location) => ({ location })));
  expect(page.children).toBeUndefined();
});

test("Jobs.cz checks hybrid workplaces before the Prague cap", async () => {
  io.input.mockReturnValue({
    sources: ["jobs.cz"],
    groupDataBi: true,
    searchQueries: ["data"],
    maxItemsPerSource: 1,
  });
  const first = {
    title: role,
    url: vacancy,
    description_text: "Join us! Lokalita: Brno, Hybrid, HPP Build data.",
  };
  const second = {
    title: role,
    url: "https://www.jobs.cz/rpd/43/",
    description_text: "Lokalita: Praha, Hybrid, HPP Build data.",
  };
  io.call.mockResolvedValue({ defaultDatasetId: "fixture" });
  io.items
    .mockResolvedValueOnce({ items: [first] })
    .mockResolvedValueOnce({ items: [second] });
  await import("../src/main.js");
  expect(io.call).toHaveBeenCalledTimes(2);
  expect(io.data.mock.calls[0][0]).toMatchObject([
    { url: second.url, location: "Praha" },
  ]);
});

test.each([
  ["Our team often visits Brno.", null, null],
  ["Lokalita: Praha, Hybrid, HPP", "Brno", "Brno"],
  ["Lokalita: Praha\nLokalita: Brno", null, null],
  ["Lokalita: Brno, Hybrid, HPP", null, "Brno"],
])("Jobs.cz respects location evidence in %s", async (text, location, city) => {
  const page = await descriptionRun([], { description_text: text, location });
  const names = page.properties.Location.rich_text;
  expect(names.map((part) => part.text.content)).toEqual(city ? [city] : []);
});

test("Jobs.cz reads a labelled workplace from a verified detail", async () => {
  const detail = marked("<p>Místo výkonu práce: Brno</p>");
  const page = await descriptionRun([detail], { location: null });
  expect(page.properties.Location.rich_text[0].text.content).toBe("Brno");
});

test("Jooble sends the workplace and preserves exact signed IDs", async () => {
  io.input.mockReturnValue({
    sources: ["cz.jooble.org"],
    searchQueries: ["data"],
    groupDataBi: true,
  });
  vi.stubEnv("JOOBLE_API_KEY", "fixture");
  const ids = ["-42", "9007199254740992", "9007199254740993", "1.5"];
  const rows = ids.map(
    (id) =>
      `{"id":${id},"title":"Data Analyst","link":"https://cz.jooble.org/jdp/${id}"}`,
  );
  io.request.mockResolvedValue(new Response(`{"jobs":[${rows.join(",")}]}`));
  await import("../src/main.js");
  const body = JSON.parse(io.request.mock.calls[0][1].body);
  expect.soft(body).toMatchObject({ location: "Praha", page: 1 });
  expect(quality("cz.jooble.org")).toMatchObject({
    returned: 3,
    screening: { invalidId: 1 },
  });
  const items = io.data.mock.calls[0][0] as DatasetRow[];
  expect(items.map((item) => item.id)).toEqual(
    ids.slice(0, 3).map((id) => "cz.jooble.org:" + id),
  );
});

test.each([
  { cities: ["Plzeň"], location: "Plzeň" },
  { cities: [], location: "Czech Republic" },
])("Jooble searches $location", async ({ cities, location }) => {
  vi.stubEnv("JOOBLE_API_KEY", "fixture");
  io.input.mockReturnValue({ sources: ["cz.jooble.org"], cities });
  io.request.mockResolvedValue(Response.json({ jobs: [] }));
  await import("../src/main.js");
  expect(JSON.parse(io.request.mock.calls[0][1].body).location).toBe(location);
});

test.each([0, -1, 1.5, 501])("rejects maxItemsPerQuery %s early", async (n) => {
  io.input.mockReturnValue({ sources: ["jobs.cz"], maxItemsPerQuery: n });
  await expect(import("../src/main.js")).rejects.toThrow(/maxItemsPerQuery/);
  expect(io.call).not.toHaveBeenCalled();
  expect(io.request).not.toHaveBeenCalled();
});

test.each(["jobs.cz", "profesia.cz", "linkedin.com", "glassdoor.com"])(
  "%s keeps query and retention limits independent",
  async (source) => {
    io.input.mockReturnValue({
      sources: [source],
      searchQueries: ["data", "sql", "data"],
      groupDataBi: true,
      cities: ["Praha", "Plzeň"],
      maxItemsPerSource: 1,
      maxItemsPerQuery: 2,
    });
    io.call.mockResolvedValue({ defaultDatasetId: "fixture" });
    io.items.mockImplementation(async () => ({
      items: [1, 2].map((id) => ({
        title: "Data Analyst",
        location: "Praha",
        url: "https://example.org/" + io.call.mock.calls.length + "/" + id,
      })),
    }));
    await import("../src/main.js");
    const calls = io.call.mock.calls.map(([, p]) => p);
    const terms = calls.map(
      (p) => p.keywords ?? p.keyword ?? p.searchQuery ?? p.titles[0],
    );
    expect(terms).toEqual(["data", "sql"]);
    const sizes = calls.map(
      (p) => p.results_wanted ?? p.rows ?? p.limit ?? p.maxItems,
    );
    expect(sizes).toEqual([2, 2]);
    expect(io.data.mock.calls[0][0]).toHaveLength(1);
  },
);

test("StartupJobs receives both limits for distinct searches", async () => {
  io.input.mockReturnValue({
    sources: ["startupjobs.cz"],
    searchQueries: ["data", "sql", "data"],
    maxItemsPerSource: 1,
    maxItemsPerQuery: 3,
  });
  io.call.mockResolvedValue({ defaultDatasetId: "fixture" });
  io.items.mockResolvedValue({ items: [] });
  await import("../src/main.js");
  expect(io.call.mock.calls[0][1]).toMatchObject({
    searchQueries: ["data", "sql"],
    maxItems: 6,
    maxItemsPerSearch: 3,
  });
});

test("Jooble limits each query and stops at the run budget", async () => {
  vi.stubEnv("JOOBLE_API_KEY", "fixture");
  io.input.mockReturnValue({
    sources: ["cz.jooble.org"],
    searchQueries: ["data", "sql", "python"],
    maxCollectionRequests: 2,
    maxItemsPerQuery: 3,
  });
  io.request.mockImplementation(async () => Response.json({ jobs: [] }));
  await import("../src/main.js");
  const bodies = io.request.mock.calls.map(([, p]) => JSON.parse(p.body));
  expect(bodies).toMatchObject([
    { keywords: "data", ResultOnPage: 3 },
    { keywords: "sql", ResultOnPage: 3 },
  ]);
  expect(quality("cz.jooble.org").limitedBy).toBe("request_limit");
});

test("Jobstack limits a shared category once", async () => {
  io.input.mockReturnValue({
    sources: ["jobstack.it"],
    searchQueries: ["data engineer", "bi developer"],
    groupDataBi: true,
    maxItemsPerQuery: 1,
  });
  const html = [123, 456]
    .map((id) => `<a href="/it-job/data-engineer/${id}">Data Engineer</a>`)
    .join("");
  io.request.mockImplementation(async () => new Response(html));
  await import("../src/main.js");
  expect(io.request).toHaveBeenCalledTimes(1);
  expect(io.data.mock.calls[0][0]).toHaveLength(1);
});

test("Cocuma caps each listing even when a page has more rows", async () => {
  io.input.mockReturnValue({
    sources: ["cocuma.cz"],
    searchQueries: ["data", "sql"],
    maxItemsPerQuery: 1,
  });
  const html = [123, 456]
    .map(
      (id) =>
        `<a class="job-thumbnail" href="/job/${id}/">
          <p class="job-thumbnail-title">Data Engineer</p></a>`,
    )
    .join("");
  io.request.mockImplementation(async () => new Response(html));
  await import("../src/main.js");
  expect(quality("cocuma.cz").returned).toBe(2);
});

test("Jobs.cz fallback shares raw capacity with the city pass", async () => {
  io.input.mockReturnValue({
    sources: ["jobs.cz"],
    searchQueries: ["data"],
    maxItemsPerQuery: 2,
  });
  io.call.mockResolvedValue({ defaultDatasetId: "fixture" });
  io.items.mockResolvedValue({
    items: [{ url: vacancy, title: "Other", location: "Plzeň" }],
  });
  await import("../src/main.js");
  expect(io.call.mock.calls.map(([, p]) => p.results_wanted)).toEqual([2, 1]);
});
