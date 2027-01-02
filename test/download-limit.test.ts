import { beforeEach, expect, test, vi } from "vitest";

const io = vi.hoisted(() => ({ call: vi.fn(), items: vi.fn() }));
vi.mock("apify", () => ({
  Actor: {
    call: io.call,
    apifyClient: { dataset: () => ({ listItems: io.items }) },
  },
  log: { info: vi.fn(), warning: vi.fn() },
}));

import {
  runGlassdoorJobs,
  runLinkedInJobs,
  runStartupJobs,
} from "../src/sources.js";

const row = (id: number) => ({
  title: "Python",
  location: "Praha",
  url: "https://example.invalid/job/" + id,
  jobUrl: "https://example.invalid/job/" + id,
});
const requested = () =>
  io.call.mock.calls.map(([, p]) => p.limit ?? p.maxItems ?? p.rows);

beforeEach(() => {
  vi.resetAllMocks();
  io.call.mockResolvedValue({
    defaultDatasetId: "offline",
    status: "SUCCEEDED",
  });
});

const queries = ["a", "b", "c"];
const sources = {
  "linkedin.com": () => runLinkedInJobs(queries, 5, ["Praha"]),
  "glassdoor.com": () => runGlassdoorJobs(queries, 5, ["Praha"]),
};

test.each(Object.entries(sources))(
  "%s counts every downloaded row, including repeats, toward the limit",
  async (_source, run) => {
    // Each search returns the same three rows, so only the raw count reaches five.
    io.items.mockImplementation(async () => ({
      items: [row(1), row(2), row(3)].slice(0, requested().at(-1)),
    }));
    await run();
    expect(requested()).toEqual([5, 2]);
  },
);

test("startupjobs.cz caps the whole run, not only each keyword", async () => {
  io.items.mockResolvedValue({ items: [] });
  await runStartupJobs(queries, 5);
  expect(io.call.mock.calls[0][1]).toMatchObject({
    maxItems: 5,
    maxItemsPerSearch: 5,
  });
});
