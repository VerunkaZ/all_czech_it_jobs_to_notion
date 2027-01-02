import { describe, expect, it } from "vitest";
import { extractPageDescription } from "../src/page-description.js";

describe("extractPageDescription", () => {
  it("extracts matching JobPosting JSON-LD from any public career-site host", () => {
    const html = `<script type="application/ld+json">
            {"@type":"JobPosting","title":"Data Engineer","description":"<p>Build reliable data pipelines.</p><ul><li>Use Python</li></ul>"}
        </script>`;

    expect(
      extractPageDescription(
        html,
        new URL("https://careers.example.com/jobs/123"),
        "Data Engineer",
      ),
    ).toContain("Build reliable data pipelines.");
  });

  it("uses a marked description when the page heading matches the offer", () => {
    const html =
      '<h1>Data Engineer</h1><section id="job-description"><p>Design and build data systems.</p></section>';

    expect(
      extractPageDescription(
        html,
        new URL("https://jobs.example.com/123"),
        "Data Engineer",
      ),
    ).toBe("Design and build data systems.");
  });

  it("rejects unrelated titles and truncated descriptions", () => {
    const unrelated =
      '<h1>Data Analyst</h1><section id="job-description">Analyze reports.</section>';
    const truncated =
      '<h1>Data Engineer</h1><section id="job-description">Build pipelines...</section>';

    expect(
      extractPageDescription(
        unrelated,
        new URL("https://jobs.example.com/1"),
        "Data Engineer",
      ),
    ).toBeNull();
    expect(
      extractPageDescription(
        truncated,
        new URL("https://jobs.example.com/2"),
        "Data Engineer",
      ),
    ).toBeNull();
  });

  it("keeps the existing Cocuma detail-page extraction", () => {
    const html = `<main id="jobDetail"><div class="col-lg-8">
            <h1 class="job-title">Data Engineer</h1>
            <p class="lead">Build data pipelines for our clients.</p>
            <div class="company-profile-row"><p>Use Python and SQL.</p></div>
        </div></main>`;

    expect(
      extractPageDescription(
        html,
        new URL("https://www.cocuma.cz/job/data-engineer/123"),
        "Data Engineer",
      ),
    ).toContain("Use Python and SQL.");
  });

  it("keeps the existing Jobstack detail-page extraction", () => {
    const html = `<article id="jobpost" class="jobpost-2023">
            <h1 class="jobpost-h1-2023">Data Engineer</h1>
            <section class="jobpost-description-2023"><div class="wysiwyg-content"><p>Build reliable platforms.</p></div></section>
            <section class="jobpost-2023-requirements"><p>Python experience.</p></section>
        </article>`;

    expect(
      extractPageDescription(
        html,
        new URL("https://www.jobstack.it/it-job/data-engineer/abc123"),
        "Data Engineer",
      ),
    ).toContain("Python experience.");
  });
});

import { extractEmployerDetailLink } from "../src/page-description.js";
it("follows only a unique explicit external employer detail link on matching vacancy", () => {
  const url = new URL("https://portal.example.org/jobs/42");
  const html =
    '<h1>Data Engineer</h1><a href="https://employer.example.org/careers/42">Detail nabídky na webu zaměstnavatele</a>';
  expect(extractEmployerDetailLink(html, url, "Data Engineer")?.href).toBe(
    "https://employer.example.org/careers/42",
  );
  expect(extractEmployerDetailLink(html, url, "Different title")).toBeNull();
  expect(
    extractEmployerDetailLink(
      html +
        '<a href="https://other.example.org/job/9">Original job posting</a>',
      url,
      "Data Engineer",
    ),
  ).toBeNull();
  expect(
    extractEmployerDetailLink(
      '<h1>Data Engineer</h1><a href="https://employer.example.org/">Original job posting</a>',
      url,
      "Data Engineer",
    ),
  ).toBeNull();
});

describe("board detail markup verified 2027-01-02", () => {
  it("extracts jobsik description when heading appends the city", () => {
    const html =
      '<h1>Cloud Solution Architect Praha</h1><div class="job-item-detail"><div class="text"><p>Shape cloud architecture.</p></div></div>';
    expect(
      extractPageDescription(
        html,
        new URL("https://www.jobsik.cz/nabidka-29112709/"),
        "Cloud Solution Architect",
      ),
    ).toBe("Shape cloud architecture.");
  });

  it("extracts prace-brigady description without the meta header", () => {
    const html = `<h1 class="mb-5">Cloud Solution Architect Praha</h1>
      <div class="stripe stripe--content"><div class="col-md-8 col-lg-9">
      <div>← zpět na přehled pozic</div><div class="mb-5">Plat: 100000 Kč</div>
      <h2>Požadavky na uchazeče</h2><p>Shape cloud architecture.</p>
      <p>Odpovědět</p></div></div>`;
    const text = extractPageDescription(
      html,
      new URL("https://www.prace-brigady.cz/inzerat.php?id=5938706"),
      "Cloud Solution Architect",
    );
    expect(text).toContain("Shape cloud architecture.");
    expect(text).not.toContain("Plat:");
  });

  it("extracts cooljobs description when heading appends the position ID", () => {
    const html =
      '<h1>T-SQL Developer (44021)</h1><content><div class="body"><p>Modernizace datové platformy.</p></div></content>';
    expect(
      extractPageDescription(
        html,
        new URL("https://www.cooljobs.eu/cz/microsoft-t-sql/44021"),
        "T-SQL Developer",
      ),
    ).toBe("Modernizace datové platformy.");
  });

  it("extracts beta.jobs.cz RichContent without JSON-LD", () => {
    const html =
      '<h1>Data Engineer</h1><div class="x4jkqW_RichContent"><p>Build pipelines.</p></div>';
    expect(
      extractPageDescription(
        html,
        new URL(
          "https://beta.jobs.cz/nabidka/adf58c6c-a455-4166-95b8-4e18a82910b5/",
        ),
        "Data Engineer",
      ),
    ).toBe("Build pipelines.");
  });
});
