import { withDatabaseSchema } from "./notion-schema-fixture.js";
import type { CapturedRequest, DatasetRow } from "./notion-fixture-types.js";
import { test, expect, vi } from "vitest";
const state = vi.hoisted(() => ({
  dataset: [] as DatasetRow[],
  requests: [] as CapturedRequest[],
  seen: [] as string[],
}));
vi.mock("apify", () => ({
  Actor: {
    init: vi.fn(),
    exit: vi.fn(),
    getInput: vi.fn(async () => ({
      sources: ["atmoskop.cz"],
      groupDataBi: true,
      cities: ["Praha"],
      maxItemsPerSource: 5,
      notionDatabaseId: "fixture-db",
    })),
    getValue: vi.fn(async () => []),
    setValue: vi.fn(async (_key: string, ids: string[]) => {
      state.seen = ids;
    }),
    pushData: vi.fn(async (x: DatasetRow[]) => state.dataset.push(...x)),
  },
  log: { info: vi.fn(), warning: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("node:dns/promises", () => ({
  Resolver: class {
    async resolve4() {
      return [];
    }
    async resolve6() {
      return [];
    }
  },
}));
const a = "https://www.atmoskop.cz";
const url = (n: number) =>
  a + "/nabidka-prace/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa" + n;
const FULL = "Complete role text.\n\nRequirements: SQL.\n\nBenefits: training.";
const detail = (title: string, city: string, id: number) =>
  `<div class="jobDescriptionDetail_JobDescriptionDetail__SJpTn"><div><h1>${title}</h1><div class="jobDescriptionDetail_JobDescriptionDetail__aboutCompanyInfo__ciCGp"><span>Synthetic Co</span></div></div><div data-cy="job-application-link"><a href="/odpovedet-na-nabidku/${url(id).split("/").at(-1)}">Apply</a></div><div class="mb-800"><div>${FULL}</div></div><div><h2>O pozici</h2><dl><div><dt>Kdo hledá:</dt><dd>Synthetic Co (Zaměstnavatel)</dd></div><div><dt>Místo pracoviště:</dt><dd>${city}</dd></div></dl></div></div>`;
test("real main pipeline with synthetic source HTML, simulated storage and Notion endpoints", async () => {
  vi.stubEnv("NOTION_TOKEN", "fixture-token");
  vi.stubEnv("notion_database_id", "fixture-db");
  const page = (body: string) =>
    new Response(body, {
      status: 200,
      headers: { "content-type": "text/html" },
    });
  vi.stubGlobal(
    "fetch",
    withDatabaseSchema(
      vi.fn(async (input: string, init: RequestInit) => {
        const u = String(input);
        if (u === a + "/prehled-pracovnich-pozic")
          return page(
            [url(1), url(2), url(3), url(1)]
              .map((x) => '<a href="' + x + '">Job</a>')
              .join(""),
          );
        if (u === a + "/prehled-pracovnich-pozic/2")
          return page("<h1>End</h1>");
        if (u === url(1)) return page(detail("Data Engineer", "Praha", 1));
        if (u === url(2)) return page(detail("Data Engineer", "Brno", 2));
        if (u === url(3)) return page(detail("Sales Assistant", "Praha", 3));
        if (u.startsWith("https://api.notion.com/v1/")) {
          const body = JSON.parse(init.body as string);
          state.requests.push({ u, body });
          if (u.endsWith("/query"))
            return new Response(
              JSON.stringify({ results: [], has_more: false }),
            );
          return new Response(JSON.stringify({ id: "fixture-page" }));
        }
        throw Error("unexpected network URL");
      }),
    ),
  );
  try {
    await import("../src/main.js");
    expect(state.dataset).toHaveLength(1);
    expect(state.dataset[0]).not.toHaveProperty("descriptionText");
    expect(state.dataset[0].url).toBe(url(1));
    const create = state.requests.find((x) => x.u.endsWith("/pages"))!.body;
    expect(
      create.children![0].toggle.children[0].paragraph.rich_text[0].text
        .content,
    ).toBe(FULL);
    expect(state.seen).toEqual([url(1)]);
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
