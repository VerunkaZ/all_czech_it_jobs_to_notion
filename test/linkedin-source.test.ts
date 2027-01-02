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

import { runLinkedInJobs } from "../src/sources.js";
import { sourceWork } from "../src/source-work.js";

type SearchInput = { titles: string[]; locations: string[]; rows: number };

/** Answer each child run from a table keyed by "query|location". */
function serve(table: Record<string, unknown[]>) {
  mocks.call.mockImplementation(async (_actor: string, input: SearchInput) => ({
    defaultDatasetId: `${input.titles[0]}|${input.locations[0]}`,
  }));
  mocks.dataset.mockImplementation((id: string) => ({
    listItems: async () => ({ items: table[id] ?? [] }),
  }));
}

const row = (id: number) => ({
  title: "Data Engineer",
  url: `https://www.linkedin.com/jobs/view/${id}`,
});

describe("LinkedIn Store Actor source", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dataset.mockReturnValue({ listItems: mocks.listItems });
  });

  it("runs the queries for one city in parallel and stops before the next city once the cap fills", async () => {
    mocks.call.mockResolvedValue({ defaultDatasetId: "dataset" });
    mocks.listItems.mockResolvedValue({
      items: [
        {
          title: "Data Engineer",
          company: "Example Co",
          location: "Praha",
          url: "https://www.linkedin.com/jobs/view/123",
          query: "data engineer",
        },
        {
          title: "Data Engineer",
          url: "https://www.linkedin.com/jobs/view/123",
        },
        {
          title: "Data Analyst",
          companyName: "Another Co",
          jobUrl: "https://www.linkedin.com/jobs/view/456",
          query: "data analyst",
        },
        {
          title: "Python Engineer",
          url: "https://www.linkedin.com/jobs/view/789",
          query: "python",
        },
        {
          title: "Data Scientist",
          url: "https://www.linkedin.com/jobs/view/999",
          query: "data scientist",
        },
      ],
    });

    const offers = await runLinkedInJobs(["data engineer", "python"], 3, [
      "Praha",
      "Brno",
    ]);

    // Both queries for Praha start together; Brno is never searched because
    // the first city already filled the relevant-offer limit.
    const call = (title: string) => [
      "BHzefUZlZRKWxkTck",
      {
        titles: [title],
        locations: ["Praha"],
        companyProfile: false,
        enrichCompany: false,
        rows: 3,
      },
    ];
    expect(mocks.call.mock.calls).toEqual([
      call("data engineer"),
      call("python"),
    ]);
    expect(offers).toMatchObject([
      {
        id: "linkedin.com:123",
        url: "https://www.linkedin.com/jobs/view/123",
        source: "linkedin.com",
        title: "Data Engineer",
        company: "Example Co",
        location: "Praha",
        query: "data engineer",
      },
      {
        id: "linkedin.com:456",
        url: "https://www.linkedin.com/jobs/view/456",
        source: "linkedin.com",
        title: "Data Analyst",
        company: "Another Co",
        query: "data analyst",
      },
      {
        id: "linkedin.com:789",
        url: "https://www.linkedin.com/jobs/view/789",
        source: "linkedin.com",
        title: "Python Engineer",
        query: "python",
      },
    ]);
  });

  it("uses Czech Republic when no city is configured and returns multiple offers", async () => {
    mocks.call.mockResolvedValue({ defaultDatasetId: "dataset" });
    mocks.listItems.mockResolvedValue({
      items: [
        { title: "Data Engineer", url: "https://www.linkedin.com/jobs/view/1" },
        { title: "Data Analyst", url: "https://www.linkedin.com/jobs/view/2" },
      ],
    });

    const offers = await runLinkedInJobs(
      ["data engineer", "data analyst"],
      5,
      [],
    );

    const options = {
      locations: ["Czech Republic"],
      companyProfile: false,
      enrichCompany: false,
    };
    // Parallel queries each ask for the full remaining relevant limit; the
    // wave total stays below the 10x raw cap.
    expect(mocks.call.mock.calls).toEqual([
      ["BHzefUZlZRKWxkTck", { ...options, titles: ["data engineer"], rows: 5 }],
      ["BHzefUZlZRKWxkTck", { ...options, titles: ["data analyst"], rows: 5 }],
    ]);
    expect(mocks.listItems).toHaveBeenCalledTimes(2);
    expect(offers.map((offer) => offer.id)).toEqual([
      "linkedin.com:1",
      "linkedin.com:2",
    ]);
  });

  it("searches each city in order, returns a repeated posting once and counts both downloads", async () => {
    serve({
      "data engineer|Praha": [row(123)],
      "data analyst|Praha": [],
      "data engineer|Brno": [
        { ...row(123), url: row(123).url + "?trackingId=fixture" },
      ],
      "data analyst|Brno": [row(456)],
    });
    const offers = await runLinkedInJobs(["data engineer", "data analyst"], 3, [
      "Praha",
      "Brno",
    ]);
    const call = (title: string, city: string, rows: number) => [
      "BHzefUZlZRKWxkTck",
      {
        titles: [title],
        locations: [city],
        rows,
        companyProfile: false,
        enrichCompany: false,
      },
    ];
    expect(mocks.call.mock.calls).toEqual([
      call("data engineer", "Praha", 3),
      call("data analyst", "Praha", 3),
      call("data engineer", "Brno", 2),
      call("data analyst", "Brno", 2),
    ]);
    expect(offers.map((offer) => offer.id)).toEqual([
      "linkedin.com:123",
      "linkedin.com:456",
    ]);
  });

  it("searches a city named in Czech and English only once", async () => {
    serve({});
    await runLinkedInJobs(["data"], 5, [
      "Praha",
      "Prague",
      "Plzeň",
      "Pilsen",
      "České Budějovice",
      "Ceske Budejovice",
      "Brno",
      "Brno",
    ]);
    const locations = () =>
      mocks.call.mock.calls.map(([, input]) => input.locations[0]);
    expect(locations()).toEqual(["Praha", "Plzeň", "České Budějovice", "Brno"]);

    vi.clearAllMocks();
    serve({});
    await runLinkedInJobs(["data"], 5, ["Prague", "Praha"]);
    expect(locations()).toEqual(["Prague"]);
  });

  it("starts every query before any finishes and keeps query order in the results", async () => {
    const pending = new Map<string, () => void>();
    mocks.call.mockImplementation(
      (_actor: string, input: SearchInput) =>
        new Promise((resolve) => {
          pending.set(input.titles[0], () =>
            resolve({ defaultDatasetId: input.titles[0] }),
          );
        }),
    );
    mocks.dataset.mockImplementation((id: string) => ({
      listItems: async () => ({ items: [row(Number(id))] }),
    }));

    const running = runLinkedInJobs(["1", "2", "3", "4"], 10, ["Praha"]);
    expect(mocks.call).toHaveBeenCalledTimes(4);
    for (const title of ["4", "3", "2", "1"]) pending.get(title)?.();
    const offers = await running;
    expect(offers.map((offer) => offer.id)).toEqual([
      "linkedin.com:1",
      "linkedin.com:2",
      "linkedin.com:3",
      "linkedin.com:4",
    ]);
  });

  it("keeps at most four child runs in flight", async () => {
    const pending: Array<() => void> = [];
    mocks.call.mockImplementation(
      (_actor: string, input: SearchInput) =>
        new Promise((resolve) => {
          pending.push(() => resolve({ defaultDatasetId: input.titles[0] }));
        }),
    );
    mocks.dataset.mockImplementation((id: string) => ({
      listItems: async () => ({ items: [row(Number(id))] }),
    }));

    const running = runLinkedInJobs(["1", "2", "3", "4", "5", "6"], 10, [
      "Praha",
    ]);
    expect(mocks.call).toHaveBeenCalledTimes(4);
    for (const release of pending.splice(0)) release();
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledTimes(6));
    for (const release of pending.splice(0)) release();
    expect((await running).map((offer) => offer.id)).toEqual([
      "linkedin.com:1",
      "linkedin.com:2",
      "linkedin.com:3",
      "linkedin.com:4",
      "linkedin.com:5",
      "linkedin.com:6",
    ]);
  });

  it("keeps the other queries when one search fails, and fails only when every search fails", async () => {
    mocks.call.mockImplementation(
      async (_actor: string, input: SearchInput) => {
        if (input.titles[0] === "bad") throw new Error("HTTP 503");
        return { defaultDatasetId: input.titles[0] };
      },
    );
    mocks.dataset.mockImplementation((id: string) => ({
      listItems: async () => ({ items: [row(Number(id))] }),
    }));

    const offers = await runLinkedInJobs(["1", "bad", "2"], 5, ["Praha"]);
    expect(offers.map((offer) => offer.id)).toEqual([
      "linkedin.com:1",
      "linkedin.com:2",
    ]);
    await expect(runLinkedInJobs(["bad"], 5, ["Praha"])).rejects.toThrow(
      "HTTP 503",
    );
  });

  it("reserves the request budget before launching a parallel wave", async () => {
    serve({ "1|Praha": [row(1)], "2|Praha": [row(2)] });
    const report = { listingRequests: 0, detailRequests: 0 };
    let budget = 2;
    const offers = await sourceWork.run(
      {
        report,
        reserve: () => (budget-- > 0 ? undefined : ("request_limit" as const)),
      },
      () => runLinkedInJobs(["1", "2", "3", "4"], 5, ["Praha"]),
    );
    expect(mocks.call).toHaveBeenCalledTimes(2);
    expect(report).toMatchObject({ limitedBy: "request_limit" });
    expect(offers.map((offer) => offer.id)).toEqual([
      "linkedin.com:1",
      "linkedin.com:2",
    ]);
  });

  it("never asks for more raw rows in total than ten times the relevant limit", async () => {
    mocks.call.mockImplementation(
      async (_actor: string, input: SearchInput) => ({
        defaultDatasetId: input.titles[0],
      }),
    );
    mocks.dataset.mockImplementation((id: string) => ({
      listItems: async () => ({ items: [row(Number(id))] }),
    }));
    const queries = Array.from({ length: 12 }, (_, i) => String(i + 1));
    // Nothing counts as relevant, so only the raw cap can stop the source.
    const offers = await runLinkedInJobs(queries, 1, ["Praha"], () => false);
    const requested = mocks.call.mock.calls.map(([, input]) => input.rows);
    expect(requested).toEqual(Array(10).fill(1));
    expect(offers).toHaveLength(10);
  });

  it("does not start an Actor run when there are no titles or no result capacity", async () => {
    expect(await runLinkedInJobs([], 5, [])).toEqual([]);
    expect(await runLinkedInJobs(["data engineer"], 0, [])).toEqual([]);
    expect(mocks.call).not.toHaveBeenCalled();
  });
});
