import { withDatabaseSchema } from "./notion-schema-fixture.js";
import type { CapturedRequest, DatasetRow } from "./notion-fixture-types.js";
import { expect, test, vi } from "vitest";
const state = vi.hoisted(() => ({
  dataset: [] as DatasetRow[],
  requests: [] as CapturedRequest[],
  seen: [] as string[],
  detailFetches: [] as string[],
}));
vi.mock("apify", () => ({
  Actor: {
    init: vi.fn(),
    exit: vi.fn(),
    getInput: vi.fn(async () => ({
      sources: ["contractors.cz"],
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
const list = "https://www.contractors.cz/cz/nabizene-pozice";
const url = (n: number) =>
  list + "/analyza-a-architektura/" + n + "-data-engineer";
const card = (n: number, title: string) =>
  '<div class="project-intro"><div class="heading-box"><h2><a href="' +
  url(n) +
  '">' +
  title +
  '</a></h2><span class="label-status">Aktuální</span></div></div>';
const FULL =
  "Complete source text.\nCo pozice obnáší\n• SQL models\n• Python pipelines";
const detail = (title: string, city: string) =>
  '<main><h1 itemprop="headline">' +
  title +
  '</h1><div class="info-stripe"><span class="label-status">Aktuální</span><div class="info-line"><span class="fa-map-marker-alt">' +
  city +
  '</span></div></div><div class="article"><div class="contract-inner"><p>Complete source text.</p><h2>Co pozice obnáší</h2><ul><li>SQL models</li><li>Python pipelines</li></ul></div><form>Contact</form></div></main>';
test("real Actor main applies common filters and writes full description only to simulated Notion", async () => {
  vi.stubEnv("NOTION_TOKEN", "fixture-token");
  vi.stubEnv("notion_database_id", "fixture-db");
  const page = (x: string) =>
    new Response(x, { status: 200, headers: { "content-type": "text/html" } });
  vi.stubGlobal(
    "fetch",
    withDatabaseSchema(
      vi.fn(async (input: string, init: RequestInit) => {
        const u = String(input);
        if (u === list)
          return page(
            "<main><h1>Pracovní nabídky</h1>" +
              card(1, "Data Engineer") +
              card(1, "Data Engineer") +
              card(2, "Data Engineer") +
              card(3, "Sales Assistant") +
              "</main>",
          );
        if ([url(1), url(2), url(3)].includes(u)) state.detailFetches.push(u);
        if (u === url(1)) return page(detail("Data Engineer", "Praha"));
        if (u === url(2)) return page(detail("Data Engineer", "Brno"));
        if (u === url(3)) return page(detail("Sales Assistant", "Praha"));
        if (u.startsWith("https://api.notion.com/v1/")) {
          const body = JSON.parse(init.body as string);
          state.requests.push({ u, body });
          return new Response(
            JSON.stringify(
              u.endsWith("/query")
                ? { results: [], has_more: false }
                : { id: "fixture-page" },
            ),
          );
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
    expect(state.detailFetches).not.toContain(url(3));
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
