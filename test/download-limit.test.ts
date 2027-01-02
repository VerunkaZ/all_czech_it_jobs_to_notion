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
  "%s counts relevant offers toward the limit, repeats only toward the raw cap",
  async (_source, run) => {
    // Each search returns the same three rows; repeats do not fill the
    // relevant limit, so every query still runs with two slots open.
    io.items.mockImplementation(async () => ({
      items: [row(1), row(2), row(3)].slice(0, requested().at(-1)),
    }));
    await run();
    expect(requested()).toEqual([5, 2, 2]);
  },
);

test("startupjobs.cz fetches up to 10x raw rows so the limit can count relevant offers", async () => {
  io.items.mockResolvedValue({ items: [] });
  await runStartupJobs(queries, 5);
  expect(io.call.mock.calls[0][1]).toMatchObject({
    maxItems: 50,
    maxItemsPerSearch: 50,
  });
});
