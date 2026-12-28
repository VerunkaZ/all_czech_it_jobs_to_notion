import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import type { DatasetRow } from "./notion-fixture-types.js";

const rows = vi.hoisted(() => [] as DatasetRow[]);
vi.mock("apify", () => ({
  Actor: {
    init() {},
    exit() {},
    getValue: () => [],
    getInput: () => ({
      indeedExport: [false, true].map((truncated, index) => ({
        countryCode: "CZ",
        title: "Data Engineer",
        url: "https://cz.indeed.com/viewjob?jk=0123456789abcde" + index,
        description_text: "Build and test data pipelines.",
        descriptionTruncated: truncated,
      })),
    }),
    pushData: (batch: DatasetRow[]) => rows.push(...batch),
  },
  log: { info() {}, warning() {}, error() {}, debug() {} },
}));

function definition(file: string) {
  return JSON.parse(
    readFileSync(new URL("../.actor/" + file, import.meta.url), "utf8"),
  );
}

const actor = definition("actor.json");

test("the public output links only to the default dataset", () => {
  expect(actor.outputSchema).toBeTruthy();
  const output = definition(actor.outputSchema);
  expect(output.actorOutputSchemaVersion).toBe(1);
  expect(Object.values(output.properties)).toEqual([
    expect.objectContaining({
      type: "string",
      template: "{{links.apiDefaultDatasetUrl}}/items",
    }),
  ]);
});

test("Actor preview publishes only declared metadata for complete and truncated offers", async () => {
  vi.stubEnv("NOTION_TOKEN", undefined);
  vi.stubEnv("notion_database_id", undefined);
  try {
    await import("../src/main.js");
  } finally {
    vi.unstubAllEnvs();
  }

  expect(rows).toHaveLength(2);
  expect(actor.storages?.dataset).toBeTruthy();
  const { fields } = definition(actor.storages.dataset);
  const keys = [
    "id",
    "source",
    "title",
    "company",
    "location",
    "salary",
    "url",
    "query",
    "scrapedAt",
  ];
  expect(fields.additionalProperties).toBe(false);
  expect(fields.required.sort()).toEqual([...keys].sort());
  expect(Object.keys(fields.properties).sort()).toEqual(
    [...keys, "resolvedUrl"].sort(),
  );
  for (const [index, row] of rows.entries()) {
    expect(Object.keys(row).sort()).toEqual([...keys].sort());
    expect(row.url).toBe(
      "https://cz.indeed.com/viewjob?jk=0123456789abcde" + index,
    );
    for (const [key, value] of Object.entries(row)) {
      expect([fields.properties[key].type].flat()).toContain(
        value === null ? "null" : typeof value,
      );
    }
  }
});
