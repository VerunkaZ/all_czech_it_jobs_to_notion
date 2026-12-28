import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";

const actor = vi.hoisted(() => ({
  init: vi.fn(),
  exit: vi.fn(),
  getInput: vi.fn(),
  getValue: vi.fn(),
  pushData: vi.fn(),
}));
vi.mock("apify", () => ({
  Actor: actor,
  log: { info: vi.fn(), warning: vi.fn() },
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.clearAllMocks();
});

// The preview import exercises main and the shared filters without a source or Notion call.
async function preview(
  cities: string[] | undefined,
  locations: string[],
  limit?: number,
) {
  vi.resetModules();
  actor.pushData.mockClear();
  vi.stubEnv("NOTION_TOKEN", undefined);
  vi.stubEnv("notion_database_id", undefined);
  actor.getInput.mockReturnValue({
    cities,
    groupDataBi: true,
    maxItemsPerSource: limit,
    indeedExport: locations.map((location, i) => ({
      title: "Data Engineer",
      countryCode: "CZ",
      location,
      url:
        "https://cz.indeed.com/viewjob?jk=" + String(i + 1).padStart(16, "0"),
    })),
  });
  await import("../src/main.js");
  return (actor.pushData.mock.calls[0]?.[0] ?? []).map(
    (row: { location: string | null }) => row.location,
  );
}

test("omitted limit matches the Console default of five", async () => {
  const schema = JSON.parse(readFileSync(".actor/input_schema.json", "utf8"));
  expect(schema.properties.maxItemsPerSource.default).toBe(5);
  expect(await preview(["Brno"], Array(7).fill("Brno"))).toHaveLength(5);
});
test("explicit limits and an unrestricted city list survive", async () => {
  expect(await preview([], ["Brno", "Praha", "Ostrava"], 2)).toEqual([
    "Brno",
    "Praha",
  ]);
});
test.each(["Brno", "Plzeň", "Praha"])(
  "hybrid requires an office in %s",
  async (city) => {
    const local = city + " (hybrid)";
    const places = [
      local,
      "Berlin / remote possible",
      "Ostrava - home office",
      "Remote (CZ)",
      "Remote - US",
      "",
    ];
    expect(await preview([city], places, 10)).toEqual([
      local,
      "Remote (CZ)",
      null,
    ]);
  },
);
test("mixed locations preserve Czech aliases and word boundaries", async () => {
  expect(
    await preview(
      ["Brno", "Plzeň"],
      ["Brnohrad", "Pilsen", "Berlin / Brno", "Remote - EU"],
      10,
    ),
  ).toEqual(["Pilsen", "Berlin / Brno", "Remote - EU"]);
});
test("omitted cities use Praha, while an explicit empty list disables city filtering", async () => {
  const places = ["Ostrava", "Prague", "Praha 6"];
  expect(await preview(undefined, places)).toEqual(["Prague", "Praha 6"]);
  expect(await preview([], places)).toEqual(places);
});

async function rolePreview(selection: Record<string, unknown>) {
  vi.stubEnv("NOTION_TOKEN", undefined);
  vi.stubEnv("notion_database_id", undefined);
  actor.getInput.mockReturnValue({
    ...selection,
    indeedExport: [
      "Data Engineer",
      "Agentic",
      "Senior Data Engineer",
      "Tester",
    ].map((title, i) => ({
      title,
      countryCode: "CZ",
      location: "Praha",
      url:
        "https://cz.indeed.com/viewjob?jk=" + String(i + 1).padStart(16, "0"),
    })),
  });
  await import("../src/main.js");
  return (actor.pushData.mock.calls[0]?.[0] ?? []).map(
    (row: { title: string }) => row.title,
  );
}

test("absent role settings match the Console group, extra keywords and exclusions", async () => {
  const { properties } = JSON.parse(
    readFileSync(".actor/input_schema.json", "utf8"),
  );
  expect(properties.groupDataBi.default).toBe(true);
  expect(properties.customKeywords.default).toContain("Agentic");
  expect(properties.excludeKeywords.default).toContain("senior");
  expect(await rolePreview({})).toEqual(["Data Engineer", "Agentic"]);
});
test("explicit empty exclusions still allow senior roles", async () => {
  expect(await rolePreview({ excludeKeywords: [] })).toEqual([
    "Data Engineer",
    "Agentic",
    "Senior Data Engineer",
  ]);
});
test("explicitly disabling the group keeps all roles off", async () => {
  expect(await rolePreview({ groupDataBi: false })).toEqual([]);
});
test("a saved custom selection does not inherit other roles", async () => {
  expect(await rolePreview({ customKeywords: ["Tester"] })).toEqual(["Tester"]);
});
test("a saved group does not inherit the default group or extra keywords", async () => {
  expect(await rolePreview({ groupQaTesting: true })).toEqual(["Tester"]);
});

test("foreign city remote is rejected unless Czech remote availability is explicit", async () => {
  expect(
    await preview(
      ["Praha"],
      [
        "Berlin / remote possible",
        "Bratislava (remote)",
        "Berlin / Remote (CZ)",
        "Berlin / hybrid remote (CZ)",
        "Remote - EU",
        "",
      ],
      10,
    ),
  ).toEqual(["Berlin / Remote (CZ)", "Remote - EU", null]);
});
