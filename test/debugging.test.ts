import { expect, test, vi } from "vitest";
import { runJobsCz, runLinkedInJobs } from "../src/sources.js";
import { parseJobstackListing } from "../src/sources/jobstack.js";

const io = vi.hoisted(() => ({ call: vi.fn(), listItems: vi.fn() }));
vi.mock("apify", () => ({
  Actor: {
    call: io.call,
    apifyClient: { dataset: () => ({ listItems: io.listItems }) },
  },
  log: { info: vi.fn() },
}));

test("LinkedIn uses full plain text and rejects flagged previews", async () => {
  io.call.mockResolvedValue({ defaultDatasetId: "fixture" });
  const url = "https://www.linkedin.com/jobs/view/";
  io.listItems.mockResolvedValueOnce({
    items: [
      { url: url + "1", title: "Data Analyst", descriptionText: "Full text" },
      { url: url + "2", descriptionText: "Preview", truncated: true },
      { url: url + "3", description: "<p>Formatted</p>" },
    ],
  });
  const rows = await runLinkedInJobs(["data"], 3, ["Praha"]);
  const texts = rows.map((row) => row.descriptionText);
  expect(texts).toEqual(["Full text", null, null]);
});

test("Jobstack reads separate fields within one posting", () => {
  const [job] = parseJobstackListing(
    '<article><a href="/it-job/data/1"><h2>Data Analyst</h2><span>SQL</span></a>' +
      '<div itemprop="hiringOrganization"><span itemprop="name">Example</span></div>' +
      '<span itemprop="addressLocality">Praha</span></article>',
    "data",
  );
  expect(job).toMatchObject({
    title: "Data Analyst",
    company: "Example",
    location: "Praha",
  });
});

test("Jobs.cz searches Prague first and uses spare capacity for remote", async () => {
  io.call.mockClear().mockResolvedValue({ defaultDatasetId: "fixture" });
  const url = "https://www.jobs.cz/rpd/";
  io.listItems
    .mockResolvedValueOnce({ items: [{ url: url + "1", location: "Praha" }] })
    .mockResolvedValueOnce({ items: [{ url: url + "2", location: "Remote" }] });
  const jobs = await runJobsCz(["data"], 2, () => true, ["Praha"]);
  const calls = io.call.mock.calls;
  expect(calls.map(([, p]) => [p.location, p.results_wanted])).toEqual([
    ["Praha", 2],
    [undefined, 1],
  ]);
  expect(jobs.map((job) => job.location)).toEqual(["Praha", "Remote"]);
});
