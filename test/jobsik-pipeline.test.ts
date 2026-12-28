import { afterEach, expect, test, vi } from "vitest";

const io = vi.hoisted(() => ({ fetchText: vi.fn() }));

vi.mock("../src/sources/fetch.js", () => ({ fetchText: io.fetchText }));

import { runJobsik } from "../src/sources/jobsik.js";

afterEach(() => vi.resetAllMocks());

function job(id: string, title: string): string {
  return `<div class="job-item"><h2 class="job-item__title"><a href="/nabidka-${id}/">${title}</a></h2></div>`;
}

test("keeps paging past irrelevant listings until the accepted-offer cap is met", async () => {
  io.fetchText
    .mockResolvedValueOnce(
      job("1", "Senior accountant") + '<a href="?paginator-page=2">Další</a>',
    )
    .mockResolvedValueOnce(job("2", "Data analyst"));

  const offers = await runJobsik(1, (offer) => offer.title === "Data analyst");

  expect(io.fetchText).toHaveBeenCalledTimes(2);
  expect(offers.map((offer) => offer.title)).toEqual([
    "Senior accountant",
    "Data analyst",
  ]);
});
