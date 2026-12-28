import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  call: vi.fn(),
  dataset: vi.fn(),
  listItems: vi.fn(),
}));

vi.mock("apify", () => ({
  Actor: {
    call: mocks.call,
    apifyClient: { dataset: mocks.dataset },
  },
  log: { info: vi.fn() },
}));

import { runGlassdoorJobs } from "../src/sources.js";

describe("Glassdoor Store Actor source", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dataset.mockReturnValue({ listItems: mocks.listItems });
  });

  it("searches every keyword/location and deduplicates normalized postings", async () => {
    mocks.call.mockResolvedValue({ defaultDatasetId: "dataset" });
    mocks.listItems.mockResolvedValue({
      items: [
        {
          jobTitle: "Data Engineer",
          employerName: "Example Co",
          locationName: "Praha",
          jobUrl: "https://www.glassdoor.com/job-listing/data-engineer-123",
        },
        {
          title: "Data Engineer duplicate",
          url: "https://www.glassdoor.com/job-listing/data-engineer-123",
        },
        {
          title: "Data Analyst",
          companyName: "Another Co",
          url: "https://www.glassdoor.com/job-listing/data-analyst-456",
        },
      ],
    });

    const offers = await runGlassdoorJobs(["data engineer", "python"], 2, [
      "Praha",
    ]);

    expect(mocks.call.mock.calls.map(([, input]) => input)).toEqual([
      {
        keyword: "data engineer",
        maxItems: 2,
        country: "https://www.glassdoor.com",
        scrapeDetails: true,
        scrapeCompanyDetails: false,
        salaryBenchmark: false,
        location: "Praha",
      },
      {
        keyword: "python",
        maxItems: 2,
        country: "https://www.glassdoor.com",
        scrapeDetails: true,
        scrapeCompanyDetails: false,
        salaryBenchmark: false,
        location: "Praha",
      },
    ]);
    expect(mocks.listItems).toHaveBeenCalledTimes(2);
    expect(offers).toMatchObject([
      {
        id: "https://www.glassdoor.com/job-listing/data-engineer-123",
        source: "glassdoor.com",
        title: "Data Engineer",
        company: "Example Co",
        location: "Praha",
        query: "data engineer",
      },
      {
        id: "https://www.glassdoor.com/job-listing/data-analyst-456",
        source: "glassdoor.com",
        title: "Data Analyst",
        company: "Another Co",
        query: "data engineer",
      },
    ]);
  });

  it("uses Czech Republic when no city is configured and skips empty searches or budgets", async () => {
    mocks.call.mockResolvedValue({ defaultDatasetId: "dataset" });
    mocks.listItems.mockResolvedValue({ items: [] });

    expect(await runGlassdoorJobs([], 5, [])).toEqual([]);
    expect(await runGlassdoorJobs(["data engineer"], 0, [])).toEqual([]);
    await runGlassdoorJobs(["data engineer"], 5, []);

    expect(mocks.call).toHaveBeenCalledExactlyOnceWith("t2FNNV3J6mvckgV2g", {
      keyword: "data engineer",
      maxItems: 5,
      country: "https://www.glassdoor.com",
      scrapeDetails: true,
      scrapeCompanyDetails: false,
      salaryBenchmark: false,
      location: "Czech Republic",
    });
  });
});
