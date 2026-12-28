import { afterEach, beforeEach, expect, test, vi } from "vitest";

const io = vi.hoisted(() => ({
  input: vi.fn(),
  data: vi.fn(),
  page: vi.fn(),
  items: vi.fn(),
  seen: vi.fn(),
  call: vi.fn(),
}));
vi.mock("apify", () => ({
  Actor: {
    init: vi.fn(),
    exit: vi.fn(),
    getInput: io.input,
    pushData: io.data,
    getValue: io.seen,
    setValue: vi.fn(),
    call: io.call,
    apifyClient: { dataset: () => ({ listItems: io.items }) },
  },
  log: { info: vi.fn(), warning: vi.fn() },
}));
vi.mock("../src/sources/fetch.js", () => ({ fetchText: io.page }));
beforeEach(() => {
  vi.stubEnv("NOTION_TOKEN", undefined);
  vi.stubEnv("notion_database_id", undefined);
  vi.resetModules();
  vi.resetAllMocks();
  io.call.mockResolvedValue({ defaultDatasetId: "offline" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function run(source: string, limit = 5) {
  io.input.mockReturnValue({
    sources: [source],
    cities: ["Praha"],
    searchQueries: ["python"],
    customKeywords: ["Python"],
    excludeKeywords: ["senior"],
    maxItemsPerSource: limit,
  });
  await import("../src/main.js");
  return (io.data.mock.calls[0]?.[0] ?? []).map(
    (offer: { url: string }) => offer.url,
  );
}

test("the first four wrong cities do not cost four of the five available slots", async () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({
    title: "Python",
    url: "https://example.invalid/job/" + i,
    location: i < 4 ? "Brno" : "Praha",
  }));
  io.items.mockResolvedValue({ items: rows });
  expect(await run("startupjobs.cz")).toEqual(
    rows.slice(4, 9).map((r) => r.url),
  );
  expect(io.call).toHaveBeenCalledTimes(2);
});

test("one Cocuma page can fill the cap after exclusions, duplicates and seen IDs", async () => {
  const card = (id: string, title = "Python") =>
    '<a class="job-thumbnail" href="/job/' +
    id +
    '"><p class="job-thumbnail-title">' +
    title +
    '</p><p class="job-thumbnail-city">Praha</p></a>';
  io.page.mockResolvedValue(
    card("x", "Senior Python") +
      card("old") +
      card("1") +
      card("1?utm_source=fixture") +
      card("2") +
      card("3"),
  );
  io.seen.mockReturnValue(["https://www.cocuma.cz/job/old"]);
  expect(await run("cocuma.cz", 2)).toEqual([
    "https://www.cocuma.cz/job/1",
    "https://www.cocuma.cz/job/2",
  ]);
  expect(io.page).toHaveBeenCalledTimes(1);
});

test.each([
  [
    "datatalk.cz",
    '<article class="h-feed"><li class="h-entry"><a class="p-name u-url" href="https://example.invalid/1">ROLE</a></li></article>',
  ],
  [
    "junior.guru",
    '<li class="jobs-item"><a class="jobs-title-link" href="/job/1">ROLE</a></li>',
  ],
  [
    "prace-brigady.cz",
    '<div class="jobOffer"><a class="jobOffer__title" href="/inzerat.php?id=1">ROLE</a></div>',
  ],
  [
    "jenfirmy.cz",
    '<div class="offer-cont"><a data-cy="offer-card-link" href="/nabidka/aaaaa1">ROLE</a></div>',
  ],
  [
    "prace.katalog.cz",
    '<div class="job"><h3><a href="/nabidka-prace/1">ROLE</a></h3></div>',
  ],
  ["jobstack.it", '<a href="/it-job/python-developer/1">ROLE</a>'],
  [
    "jobsik.cz",
    '<div class="job-item"><h2 class="job-item__title"><a href="/nabidka-1/">ROLE</a></h2></div>',
  ],
])(
  "%s uses a later relevant posting on the same listing",
  async (source, html) => {
    io.page
      .mockResolvedValueOnce(
        html.replace("ROLE", "Senior Python") +
          html.replace("1", "2").replace("ROLE", "Python"),
      )
      .mockResolvedValue("");
    expect(await run(source, 1)).toEqual([expect.stringMatching(/2\/?$/)]);
  },
);
test("Jooble checks the rest of page one without fetching page two", async () => {
  vi.stubEnv("JOOBLE_API_KEY", "synthetic");
  const request = vi.fn(async () =>
    Response.json({
      jobs: ["Senior Python", "Python"].map((title, i) => ({
        id: i + 1,
        title,
        link: "https://cz.jooble.org/jobs/" + (i + 1),
      })),
    }),
  );
  vi.stubGlobal("fetch", request);
  expect(await run("cz.jooble.org", 1)).toEqual([
    "https://cz.jooble.org/jobs/2",
  ]);
  expect(request).toHaveBeenCalledTimes(2);
});
test.each(["jobs.cz", "profesia.cz"])(
  "%s considers every row already returned by one child",
  async (source) => {
    const rows = ["Senior Python", "Python"].map((title, i) => ({
      title,
      location: "Prague",
      url: "https://example.invalid/job/" + i,
    }));
    io.items.mockResolvedValue({ items: rows });
    expect(await run(source, 1)).toEqual([rows[1].url]);
    expect(io.call).toHaveBeenCalledTimes(source === "jobs.cz" ? 2 : 1);
  },
);

test("Jooble sends every keyword and native selected city plus bounded nationwide fallback", async () => {
  vi.stubEnv("JOOBLE_API_KEY", "synthetic");
  const terms = [
    "python",
    "django",
    "flask",
    "developer",
    "programator",
    "sql",
    "tester",
  ];
  io.input.mockReturnValue({
    sources: ["cz.jooble.org"],
    cities: ["Praha"],
    searchQueries: terms,
    customKeywords: terms,
    maxItemsPerSource: 1,
  });
  const request = vi.fn(async (_url, _init: RequestInit) =>
    Response.json({ totalCount: 0, jobs: [] }),
  );
  vi.stubGlobal("fetch", request);
  await import("../src/main.js");
  expect(
    request.mock.calls.map(([, init]) => JSON.parse(init.body as string)),
  ).toEqual([
    { keywords: terms.join(", "), location: "Praha", page: "1" },
    { keywords: terms.join(", "), location: "Czech Republic", page: "1" },
  ]);
});
