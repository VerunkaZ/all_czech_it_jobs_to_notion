import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { databaseProperties } from "./notion-schema-fixture.js";

const io = vi.hoisted(() => ({
  input: vi.fn(),
  request: vi.fn(),
  call: vi.fn(),
  info: vi.fn(),
  proxy: vi.fn(),
  data: vi.fn(),
}));
vi.mock("apify", () => ({
  Actor: {
    init: vi.fn(),
    exit: vi.fn(),
    getInput: io.input,
    getValue: vi.fn(),
    setValue: vi.fn(),
    call: io.call,
    createProxyConfiguration: io.proxy,
    pushData: io.data,
    apifyClient: {
      dataset: () => ({ listItems: async () => ({ items: [] }) }),
    },
  },
  log: { info: io.info, warning: vi.fn(), error: vi.fn() },
}));
const url = "https://api.notion.com/v1/databases/fixture";
beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("NOTION_TOKEN", "synthetic");
  vi.stubEnv("notion_database_id", "fixture");
  vi.stubGlobal("fetch", io.request);
  io.input.mockReturnValue({ sources: ["jobs.cz"], searchQueries: ["data"] });
  io.call.mockResolvedValue({
    status: "SUCCEEDED",
    defaultDatasetId: "fixture",
  });
  let time = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => (time += 1000));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const selection = JSON.parse(readFileSync(".actor/input_schema.json", "utf8"))
  .properties.sources;
const blocked = ["inwork.cz", "tip-prace.cz"];
const active = (selection.default as string[]).filter(
  (s) => !blocked.includes(s) && s !== "join.titans.eu",
);
function schemaResponse(properties: unknown) {
  io.request.mockImplementation(async (u, init) => {
    if (u === url && init.method === "GET")
      return Response.json({ properties });
    if (u === url + "/query")
      return Response.json({ results: [], has_more: false });
    throw Error("Unexpected request");
  });
}
test("Console and omitted-input runs select every automated parser and skip refused sources", async () => {
  const ids = selection.default;
  expect(ids).toEqual(selection.prefill);
  expect(ids).toHaveLength(31);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toEqual(
    expect.arrayContaining(["atmoskop.cz", "contractors.cz", ...blocked]),
  );
  expect(ids).not.toContain("indeed.com");
  io.input.mockReturnValue({ maxCollectionRequests: 1 });
  schemaResponse(databaseProperties(active));
  await import("../src/main.js");
  const reports = io.info.mock.calls
    .map(([s]) => s)
    .filter((s) => s.startsWith("SOURCE_QUALITY "));
  expect(reports.map((s) => s.split(":")[0].split(" ")[1]).sort()).toEqual(
    ids.filter((s: string) => s !== "join.titans.eu").sort(),
  );
  for (const id of blocked)
    expect(
      reports.find((s) => s.startsWith("SOURCE_QUALITY " + id + ":")),
    ).toContain("access_refused");
  expect(io.proxy).not.toHaveBeenCalled();
  expect(io.call).toHaveBeenCalledTimes(1);
});
test("explicitly selecting a refused parser never contacts it or uses a proxy", async () => {
  io.input.mockReturnValue({ sources: blocked });
  vi.stubEnv("NOTION_TOKEN", undefined);
  await import("../src/main.js");
  expect(io.proxy).not.toHaveBeenCalled();
  expect(io.request).not.toHaveBeenCalled();
  expect(
    io.info.mock.calls.filter(([s]) => s.includes("access_refused")),
  ).toHaveLength(2);
});
test("checks just the selected source before lookup and collection", async () => {
  schemaResponse(databaseProperties(["jobs.cz"]));
  await import("../src/main.js");
  expect(io.request.mock.calls.map(([u, init]) => [u, init.method])).toEqual([
    [url, "GET"],
    [url + "/query", "POST"],
  ]);
  expect(io.request.mock.calls[0][1].headers["Notion-Version"]).toBe(
    "2022-06-28",
  );
  expect(io.request.mock.invocationCallOrder[1]).toBeLessThan(
    io.call.mock.invocationCallOrder[0],
  );
});
test.each(Object.keys(databaseProperties()))(
  "stops on an invalid %s property before paid work",
  async (key) => {
    schemaResponse({
      ...databaseProperties(),
      [key]: { type: key === "Source" ? "rich_text" : "number" },
    });
    await expect(import("../src/main.js")).rejects.toThrow(
      new RegExp("Notion.*" + key),
    );
    expect(io.request).toHaveBeenCalledTimes(1);
    expect(io.call).not.toHaveBeenCalled();
    expect(io.data).not.toHaveBeenCalled();
  },
);
test("reports all missing selected options, using the written Titans ID", async () => {
  io.input.mockReturnValue({
    sources: ["join.titans.eu", "contractors.cz", "atmoskop.cz"],
  });
  schemaResponse(databaseProperties(["join.titans.eu"]));
  await expect(import("../src/main.js")).rejects.toThrow(
    /Source.*titans\.cz.*contractors\.cz.*atmoskop\.cz/,
  );
  expect(io.request).toHaveBeenCalledTimes(1);
  expect(io.call).not.toHaveBeenCalled();
});
test("stops on schema access failure without exposing the response", async () => {
  io.request.mockImplementation(
    async () => new Response("private response", { status: 403 }),
  );
  await expect(import("../src/main.js")).rejects.toThrow(
    /^Notion schema check failed: HTTP 403$/,
  );
  expect(io.call).not.toHaveBeenCalled();
});
test("a temporary schema failure is retried before a single collection", async () => {
  schemaResponse(databaseProperties());
  io.request.mockResolvedValueOnce(new Response("", { status: 503 }));
  await import("../src/main.js");
  expect(io.request.mock.calls.map(([u]) => u)).toEqual([
    url,
    url,
    url + "/query",
  ]);
  expect(io.call).toHaveBeenCalledTimes(1);
});
test("manual export writes require the import source option", async () => {
  io.input.mockReturnValue({
    indeedExport: [{}],
    indeedExportWriteToNotion: true,
  });
  schemaResponse(databaseProperties(["jobs.cz"]));
  await expect(import("../src/main.js")).rejects.toThrow(/Source.*indeed\.com/);
  expect(io.call).not.toHaveBeenCalled();
});
