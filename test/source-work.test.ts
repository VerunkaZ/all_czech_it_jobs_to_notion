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
    .toEqual(["data", "sql"]);
  expect
    .soft(inputs.filter((p) => p.searchQuery).map((p) => p.searchQuery))
    .toEqual(["data", "sql"]);
  expect
    .soft(inputs.find((p) => p.searchQueries).searchQueries)
    .toEqual(["data", "sql"]);
  expect
    .soft(inputs.filter((p) => p.location).map((p) => [p.keyword, p.location]))
    .toEqual([
      ["data", "Brno"],
      ["data", "Praha"],
      ["sql", "Brno"],
      ["sql", "Praha"],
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
  expect(io.data.mock.calls[0][0].map((row) => row.url)).toEqual([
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
