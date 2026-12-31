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
  const city = { url: url + "1", location: "Praha" };
  const remote = { url: url + "2", location: "Remote" };
  io.listItems.mockResolvedValueOnce({ items: [city] });
  io.listItems.mockResolvedValueOnce({ items: [remote] });
  const jobs = await runJobsCz(["data"], 2, () => true, ["Praha"]);
  const calls = io.call.mock.calls;
  expect(calls.map(([, p]) => [p.location, p.results_wanted])).toEqual([
    ["Praha", 2],
    [undefined, 1],
  ]);
  expect(jobs.map((job) => job.location)).toEqual(["Praha", "Remote"]);
});

test("Junior Guru reads catalog cards", async () => {
  const junior = await import("../src/sources/junior-guru.js");
  const jobs = junior.parseJuniorGuruListing(`
    <li class="catalog-item openable tagged">
      <a class="catalog-title-link" href="/jobs/1">Data Analyst</a>
      <strong class="catalog-info-item">Fixture</strong>
      <span class="catalog-info-item"><i class="bi bi-geo-alt"></i>Praha</span>
    </li>`);
  expect(jobs).toMatchObject([
    { title: "Data Analyst", company: "Fixture", location: "Praha" },
  ]);
});

test("Jobstack fills missing fields only from the matching detail", async () => {
  const { extractPageDescription } = await import("../src/page-description.js");
  const html = `<main id="jobpost" class="jobpost-2023">
    <h1 class="jobpost-h1-2023">Data Engineer</h1>
    <ul class="jobpost-values-2023"><li><a href="/company-profile/example/1">Fixture</a></li></ul>
    <table><tr><th>Místo pracoviště</th><td>Praha 7</td></tr></table>
    <div class="jobpost-description-2023"><div class="wysiwyg-content">Build reports.</div></div>
  </main>`;
  const url = new URL("https://www.jobstack.it/it-job/data/123");
  const fields = { company: null, location: null };
  extractPageDescription(html, url, "Different role", undefined, fields);
  expect(fields.company).toBeNull();
  extractPageDescription(html, url, "Data Engineer", undefined, fields);
  expect(fields).toEqual({ company: "Fixture", location: "Praha 7" });
});

test("Jobs.cz reads a workplace from a matching structured posting", async () => {
  const { extractPageDescription } = await import("../src/page-description.js");
  const url = new URL("https://www.jobs.cz/rpd/123/");
  const fields = { company: "Existing", location: null };
  const html = `<script type="application/ld+json">{
    "@type":"JobPosting","title":"Data Engineer","description":"Build reports.",
    "hiringOrganization":{"name":"Fixture"},
    "jobLocation":{"address":{"addressLocality":"Praha"}}
  }</script>`;
  extractPageDescription(html, url, "Data Engineer", undefined, fields);
  expect(fields).toEqual({ company: "Existing", location: "Praha" });
});

test("Contractors retains accepted jobs on a later timeout", async () => {
  const { runContractors } = await import("../src/sources/contractors.js");
  const card = (n: number) => `
    <div class="project-intro"><div class="heading-box">
    <h2><a href="/cz/nabizene-pozice/data/${n}-engineer">Data Engineer</a></h2>
    <span class="label-status">Aktuální</span></div></div>`;
  const listing = `<main><h1>Pracovní nabídky</h1>${card(1)}${card(2)}</main>`;
  const detail = `<main><h1 itemprop="headline">Data Engineer</h1>
      <div class="info-stripe"><span class="label-status">Aktuální</span>
      <div class="info-line"><span class="fa-map-marker-alt">Praha</span></div></div>
      <div class="article"><div class="contract-inner"><h2>Role</h2>Build reports.</div></div></main>`;
  const read = vi
    .fn()
    .mockResolvedValueOnce(listing)
    .mockResolvedValueOnce(detail)
    .mockRejectedValueOnce(new DOMException("Timeout", "TimeoutError"));
  expect(await runContractors(2, () => true, read)).toHaveLength(1);
});
