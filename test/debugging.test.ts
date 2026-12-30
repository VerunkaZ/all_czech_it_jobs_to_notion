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
    ],
  });
  const rows = await runLinkedInJobs(["data"], 2, ["Praha"]);
  expect(rows.map((row) => row.descriptionText)).toEqual(["Full text", null]);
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
