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
  expect(io.call).toHaveBeenCalledTimes(11);
  expect(io.items).toHaveBeenCalledTimes(8);
  expect(io.request).not.toHaveBeenCalled();
  expect(quality("jobs.cz")).toMatchObject({
    collectionMs: 42,
    listingRequests: 0,
    detailRequests: 0,
    child: { calls: 6, priced: 4, reportedUsd: 0.75 },
  });
  expect(quality("profesia.cz")).toMatchObject({
    status: "failed",
    child: { calls: 3, failed: 3, priced: 0, reportedUsd: null },
  });
  expect(quality("startupjobs.cz").child).toEqual({
    calls: 2,
    priced: 2,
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

test("Jobsik searches another listing page when the first page has no relevant job", async () => {
  input(["jobsik.cz"], ["data"]);
  const pageOne =
    '<div class="job-item"><h2 class="job-item__title"><a href="/nabidka-1/">Senior accountant</a></h2><span class="job-item__place">Brno</span></div>' +
    '<a href="?paginator-page=2">Další</a>';
  const pageTwo =
    '<div class="job-item"><h2 class="job-item__title"><a href="/nabidka-2/">Data analyst</a></h2><span class="job-item__place">Brno</span></div>';
  let listing = 0;
  io.request.mockImplementation(async (url) => {
    if (new URL(url).hostname === "www.jobsik.cz") {
      listing++;
      return new Response(listing === 1 ? pageOne : pageTwo);
    }
    return new Response("not found", { status: 404 });
  });

  await import("../src/main.js");

  expect(listing).toBe(2);
  expect(quality("jobsik.cz")).toMatchObject({
    returned: 2,
    filteredOut: 1,
    kept: 1,
    matched: 1,
    listingRequests: 2,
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
    .soft([
      ...new Set(inputs.filter((p) => p.results_wanted).map((p) => p.keyword)),
    ])
    .toEqual(["data", "sql"]);
  expect
    .soft([
      ...new Set(inputs.filter((p) => p.searchQuery).map((p) => p.searchQuery)),
    ])
    .toEqual(["data", "sql"]);
  expect
    .soft(inputs.find((p) => p.searchQueries).searchQueries)
    .toEqual(["data", "sql"]);
  expect(
    inputs
      .filter((p) => p.location)
      .map((p) => `${p.keyword}:${p.location}`)
      .sort(),
  ).toEqual(
    [
      "data:Brno",
      "data:Praha",
      "sql:Brno",
      "sql:Praha",
      "data:Brno",
      "data:Praha",
      "sql:Brno",
      "sql:Praha",
    ].sort(),
  );
  expect.soft(quality("cocuma.cz").listingRequests).toBe(2);
  expect(io.data).not.toHaveBeenCalled();
});

test("default job searches include the selected role terms and console keywords", async () => {
  io.input.mockReturnValue({ sources: ["jobs.cz"], maxItemsPerSource: 1 });
  io.call.mockImplementation(async (_actor, params) => ({
    defaultDatasetId: params.keyword,
    status: "SUCCEEDED",
  }));
  io.items.mockResolvedValue({ items: [] });
  await import("../src/main.js");
  const terms = [
    ...new Set(io.call.mock.calls.map(([, params]) => params.keyword)),
  ];
  expect(terms).toContain("data governance");
  expect(terms).toContain("agentic AI");
  expect(terms).toContain("AI data");
  expect(new Set(terms).size).toBe(terms.length);
  expect(terms.length).toBeGreaterThan(30);
});

test("explicit query terms are whitespace-normalized and case-insensitively deduplicated", async () => {
  io.input.mockReturnValue({
    sources: ["jobs.cz"],
    searchQueries: [" Data Engineer ", "data   engineer", " SQL "],
    maxItemsPerSource: 1,
  });
  io.call.mockImplementation(async (_actor, params) => ({
    defaultDatasetId: params.keyword,
    status: "SUCCEEDED",
  }));
  io.items.mockResolvedValue({ items: [] });
  await import("../src/main.js");
  expect([
    ...new Set(io.call.mock.calls.map(([, params]) => params.keyword)),
  ]).toEqual(["Data Engineer", "SQL"]);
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

test("Cooljobs counts unique offers only after detail location filtering", async () => {
  io.input.mockReturnValue({
    sources: ["cooljobs.eu"],
    cities: ["Brno"],
    groupDataBi: true,
    maxItemsPerSource: 1,
  });
  const card = (n: number, title: string, detail = true) =>
    '<content class="feed_item" data-code="p' +
    n +
    '"><h1>' +
    title +
    "</h1>" +
    (detail ? '<a href="/cz/job/' + n + '">Detail</a>' : "") +
    "</content>";
  io.request.mockImplementation(async (arg) => {
    const url = String(arg);
    if (url.endsWith("/cz"))
      return new Response(
        card(10, "Data Engineer", false) +
          card(10, "Data Engineer") +
          card(11, "Data Analyst"),
        { headers: { "content-type": "text/html" } },
      );
    const number = url.endsWith("/10") ? "10" : "11";
    const city = number === "10" ? "Praha" : "Brno";
    return new Response(
      "<h1>" +
        (number === "10" ? "Data Engineer" : "Data Analyst") +
        " (" +
        number +
        ') </h1><div class="field"><label>Místo</label><div>' +
        city +
        "</div></div>",
      { headers: { "content-type": "text/html" } },
    );
  });
  await import("../src/main.js");
  expect(io.request.mock.calls.map(([url]) => url)).toEqual([
    "https://www.cooljobs.eu/cz",
    "https://www.cooljobs.eu/cz/job/10",
    "https://www.cooljobs.eu/cz/job/11",
  ]);
  expect(io.data.mock.calls[0][0].map((row: DatasetRow) => row.url)).toEqual([
    "https://www.cooljobs.eu/11",
  ]);
  expect(quality("cooljobs.eu")).toMatchObject({
    discovery: "partial",
    reason: "listing_page_only",
  });
});

test("Cooljobs inspects no more than twelve detail candidates per listing", async () => {
  io.input.mockReturnValue({
    sources: ["cooljobs.eu"],
    cities: ["Brno"],
    groupDataBi: true,
    maxItemsPerSource: 20,
  });
  const cards = Array.from(
    { length: 13 },
    (_, index) =>
      '<content class="feed_item" data-code="p' +
      (index + 20) +
      '"><h1>Data Engineer</h1><a href="/cz/job/' +
      (index + 20) +
      '">Detail</a></content>',
  ).join("");
  io.request.mockImplementation(async (arg) => {
    const url = String(arg);
    if (url.endsWith("/cz")) return new Response(cards);
    const number = new URL(url).pathname.split("/").at(-1);
    return new Response(
      "<h1>Data Engineer (" +
        number +
        ')</h1><div class="field"><label>Místo</label><div>Praha</div></div>',
      { headers: { "content-type": "text/html" } },
    );
  });
  await import("../src/main.js");
  expect(io.request).toHaveBeenCalledTimes(13);
  expect(quality("cooljobs.eu").detailRequests).toBe(12);
  expect(io.data).not.toHaveBeenCalled();
});

test("Jobstack reports an unavailable listing instead of a successful empty search", async () => {
  input(["jobstack.it"], ["python"]);
  io.request.mockResolvedValue(new Response("", { status: 503 }));
  await import("../src/main.js");
  expect(quality("jobstack.it")).toMatchObject({
    status: "failed",
    discovery: "failed",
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
    discovery: "partial",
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
  expect(quality("getjob.cz")).toMatchObject({
    status: "ok",
    discovery: "empty",
    returned: 0,
  });
  expect(quality("getjob.cz")).not.toHaveProperty("reason");
  expect(quality("itjobs.cz")).toMatchObject({
    status: "failed",
    discovery: "failed",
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
  responses: Array<string | number | Error>,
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
        const res = Object.assign(new EventEmitter(), {
          statusCode: typeof fixture === "number" ? fixture : 200,
          headers: { "content-type": "text/html" },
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

test("Glassdoor searches every supplied term before the parent applies the result cap", async () => {
  io.input.mockReturnValue({
    sources: ["glassdoor.com"],
    searchQueries: ["data", "sql"],
    cities: ["Praha"],
    groupDataBi: true,
    maxItemsPerSource: 1,
  });
  io.call.mockImplementation(async (_actor, params) => ({
    defaultDatasetId: params.keyword,
    status: "SUCCEEDED",
  }));
  io.items.mockImplementation(async (datasetId) => ({
    items: [
      {
        jobTitle: "Data Engineer",
        jobUrl: "https://www.glassdoor.com/job-listing/one-123",
        locationName: "Praha",
        query: datasetId,
      },
    ],
  }));
  await import("../src/main.js");
  expect(io.call.mock.calls.map(([, params]) => params.keyword)).toEqual([
    "data",
    "sql",
  ]);
  expect(io.data.mock.calls[0][0]).toHaveLength(1);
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
    ["data", "sql", "unused"].flatMap((keyword) => [
      { keyword, location: "Praha", results_wanted: 1, collectDetails: true },
      { keyword, results_wanted: 1, collectDetails: true },
    ]),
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

test("Jobs.cz searches each selected city plus one fallback for remote and unknown listings", async () => {
  io.input.mockReturnValue({
    sources: ["jobs.cz"],
    searchQueries: ["data"],
    cities: ["Praha", "Brno", "Brno"],
    maxItemsPerSource: 1,
    groupDataBi: true,
  });
  io.call.mockImplementation(async (_actor, params) => ({
    defaultDatasetId: params.location ?? "unfiltered",
    status: "SUCCEEDED",
  }));
  const offer = (id: number, location?: string) => ({
    title: "Data Engineer",
    url: `https://www.jobs.cz/rpd/${id}/`,
    ...(location ? { location } : {}),
  });
  io.items
    .mockResolvedValueOnce({ items: [offer(1, "Praha")] })
    .mockResolvedValueOnce({ items: [offer(2, "Brno")] })
    .mockResolvedValueOnce({
      items: [
        offer(1, "Praha"),
        offer(3, "Remote"),
        offer(4),
        offer(5, "Ostrava (hybrid remote)"),
      ],
    });
  await import("../src/main.js");
  expect(io.call.mock.calls.map(([, params]) => params)).toEqual([
    {
      keyword: "data",
      location: "Praha",
      results_wanted: 1,
      collectDetails: true,
    },
    {
      keyword: "data",
      location: "Brno",
      results_wanted: 1,
      collectDetails: true,
    },
    { keyword: "data", results_wanted: 1, collectDetails: true },
  ]);
  expect(quality("jobs.cz")).toMatchObject({ returned: 4, kept: 1 });
  expect(io.data.mock.calls[0][0]).toHaveLength(1);
});

test("Jobs.cz performs one unfiltered search when no city is selected", async () => {
  io.input.mockReturnValue({
    sources: ["jobs.cz"],
    searchQueries: ["data"],
    cities: [],
    maxItemsPerSource: 1,
    groupDataBi: true,
  });
  io.call.mockResolvedValue({ defaultDatasetId: "jobs", status: "SUCCEEDED" });
  io.items.mockResolvedValue({
    items: [
      {
        title: "Data Engineer",
        url: "https://www.jobs.cz/rpd/41/",
      },
    ],
  });
  await import("../src/main.js");
  expect(io.call.mock.calls.map(([, params]) => params)).toEqual([
    { keyword: "data", results_wanted: 1, collectDetails: true },
  ]);
  expect(io.data.mock.calls[0][0]).toHaveLength(1);
});

test("Profesia fetches details in its child run before the shared city filter", async () => {
  io.input.mockReturnValue({
    sources: ["profesia.cz"],
    searchQueries: ["data"],
    cities: ["Praha"],
    maxItemsPerSource: 1,
    groupDataBi: true,
  });
  io.call.mockResolvedValue({
    defaultDatasetId: "profesia",
    status: "SUCCEEDED",
  });
  io.items.mockResolvedValue({
    items: [
      {
        title: "Data Engineer",
        url: "https://www.profesia.cz/prace/data-engineer/C123",
        location: "Praha",
        description_text: "Complete synthetic job description.",
      },
    ],
  });
  await import("../src/main.js");
  expect(io.call.mock.calls[0][1]).toEqual({
    searchQuery: "data",
    maxItems: 1,
    fetchDetails: true,
  });
  expect(io.data.mock.calls[0][0][0].location).toBe("Praha");
});

test("StartupJobs uses documented native filters and returns full descriptions", async () => {
  io.input.mockReturnValue({
    sources: ["startupjobs.cz"],
    searchQueries: ["data", "sql"],
    cities: ["Praha"],
    maxItemsPerSource: 1,
    groupDataBi: true,
  });
  io.call.mockImplementation(async (_actor, params) => ({
    defaultDatasetId: params.locations ? "city" : "fallback",
    status: "SUCCEEDED",
  }));
  io.items.mockResolvedValue({
    items: [
      {
        title: "Data Engineer",
        url: "https://www.startupjobs.cz/nabidka/123/data-engineer",
        location: "Praha",
        description: "Complete synthetic StartupJobs description.",
      },
    ],
  });
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  const pages: PageBody[] = [];
  io.request.mockImplementation(async (url, init) => {
    const address = String(url);
    if (address.endsWith("/query"))
      return Response.json({ results: [], has_more: false });
    if (!address.endsWith("/pages")) throw Error("Unexpected fixture request");
    pages.push(JSON.parse(init.body));
    return Response.json({ id: "fixture-page" });
  });
  await import("../src/main.js");
  expect(io.call.mock.calls.map(([, params]) => params)).toEqual([
    expect.objectContaining({
      searchQueries: ["data", "sql"],
      locations: ["Praha"],
      includeRemoteJobs: true,
      titleKeywords: expect.arrayContaining(["data engineer", "SQL"]),
      maxItems: 2,
      maxItemsPerSearch: 1,
      includeDetails: true,
      descriptionMaxLength: 0,
      includeCompanyInfo: false,
      includeEmployerRating: false,
      marketOverview: false,
    }),
    expect.not.objectContaining({ locations: expect.anything() }),
  ]);
  expect(pages).toHaveLength(1);
  expect(
    pages[0].children?.[0].toggle.children[0].paragraph.rich_text[0].text
      .content,
  ).toBe("Complete synthetic StartupJobs description.");
  expect(io.data.mock.calls[0][0][0]).not.toHaveProperty("descriptionText");
});

test("Glassdoor stops after a confirmed child authentication-service failure", async () => {
  input(["glassdoor.com"], ["data", "sql", "etl"]);
  io.call.mockResolvedValue({
    defaultDatasetId: "empty",
    status: "FAILED",
    statusMessage:
      "auth-failed: cookie service returned HTTP 502 private-marker",
    usageTotalUsd: 0.125,
  });
  io.items.mockResolvedValue({ items: [] });
  await import("../src/main.js");
  expect(io.call).toHaveBeenCalledTimes(1);
  expect(quality("glassdoor.com")).toMatchObject({
    status: "failed",
    discovery: "failed",
    reason: "child_auth_failed",
    child: { calls: 1, failed: 1, reportedUsd: 0.125 },
  });
  expect(
    JSON.stringify([io.info.mock.calls, io.warning.mock.calls]),
  ).not.toContain("private-marker");
});
