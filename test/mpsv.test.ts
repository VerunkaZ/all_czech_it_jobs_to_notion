import { describe, expect, it, vi } from "vitest";
import {
  MPSV_CITIES,
  MPSV_INDEX,
  parseMpsvCities,
  parseMpsvVacancies,
  recentMpsvFiles,
  runMpsv,
} from "../src/sources/mpsv.js";

const now = new Date("2026-12-05T12:00:00Z");
const dictionary = { polozky: [{ id: "Obec/554782", nazev: { cs: "Praha" } }] };
const batch = (...polozky: object[]) => ({ polozky });
const row = (portalId: number, overrides = {}) => ({
  portalId,
  datumZmeny: "2026-12-03T08:00:00Z",
  pozadovanaProfese: { cs: "Data Engineer" },
  typZmenyOpenData: { id: "TypyZmenOpenData/novy" },
  zverejnovat: { id: "ZverejnovatVpm/ano" },
  pocetMist: 1,
  profeseCzIsco: { id: "CzIsco/25120" },
  typMzdy: { id: "TypMzdy/mesic" },
  mesicniMzdaOd: 95000,
  zamestnavatel: { nazev: "Data Co" },
  mistoVykonuPrace: {
    pracoviste: [
      {
        email: "not-exported@example.test",
        adresa: { obec: { id: "Obec/554782" } },
      },
    ],
  },
  ...overrides,
});

describe("MPSV public vacancy changes", () => {
  it("uses only recent files from the exact published index pattern", () => {
    const html =
      [
        "2026-11-01",
        "2026-12-01",
        "2026-12-02",
        "2026-12-03",
        "2026-12-04",
        "2026-12-10",
      ]
        .map(
          (d) =>
            `<a href="volna-mista-prirustek-${d}.json">export</a>` +
            `<a href="volna-mista-prirustek-${d}.json.gz">export gz</a>`,
        )
        .join("") +
      '<a href="https://example.test/volna-mista-prirustek-2026-12-05.json">foreign</a>';
    expect(recentMpsvFiles(html, now)).toEqual(
      ["02", "03", "04"].map(
        (d) => `${MPSV_INDEX}volna-mista-prirustek-2026-12-${d}.json.gz`,
      ),
    );
  });

  it("joins municipality codes and exports no contact fields", () => {
    const [offer] = parseMpsvVacancies(
      [batch(row(101))],
      parseMpsvCities(dictionary),
      now,
    );
    expect(offer).toMatchObject({
      id: "mpsv.cz:101",
      title: "Data Engineer",
      company: "Data Co",
      location: "Praha",
      salary: "od 95\u00a0000 Kč/měsíc",
      url: "https://www.uradprace.cz/web/cz/volna-mista-v-cr#/volna-mista-detail/101",
    });
    expect(JSON.stringify(offer)).not.toContain("not-exported");
  });

  it("retains the entire published vacancy text without collapsing paragraphs", () => {
    const description =
      "Role: data engineering\n\nRequirements: SQL\n" +
      "Long detail. ".repeat(450);
    const [offer] = parseMpsvVacancies(
      [batch(row(101, { upresnujiciInformace: { cs: description } }))],
      new Map(),
      now,
    );
    expect(offer.descriptionText).toBe(description);
  });

  it("honors cancellations, expiry, visibility, and ICT/data scope", () => {
    const older = batch(
      row(101),
      row(102),
      row(103, { expirace: "2026-12-04" }),
      row(104, { zverejnovat: { id: "ZverejnovatVpm/anosp" } }),
      row(105, {
        pozadovanaProfese: { cs: "Skladník" },
        profeseCzIsco: { id: "CzIsco/4321" },
      }),
    );
    const newer = batch(
      row(101, {
        datumZmeny: "2026-12-04T08:00:00Z",
        typZmenyOpenData: { id: "TypyZmenOpenData/zruseny" },
      }),
    );
    expect(
      parseMpsvVacancies([older, newer], new Map(), now).map((o) => o.id),
    ).toEqual(["mpsv.cz:102"]);
  });

  it("keeps the hourly wage unit and applies the cap before shared filtering", async () => {
    const filename = "volna-mista-prirustek-2026-12-04.json";
    const download = vi.fn(async (url: string) => {
      if (url === MPSV_INDEX) return `<a href="${filename}">export</a>`;
      if (url === MPSV_CITIES) return JSON.stringify(dictionary);
      return JSON.stringify(
        batch(
          row(102, { typMzdy: { id: "TypMzdy/hod" }, mesicniMzdaOd: 250 }),
          row(101),
          row(103),
        ),
      );
    });
    const hits = await runMpsv(1, () => true, now, download);
    expect(download).toHaveBeenCalledTimes(3);
    expect(hits).toMatchObject([
      { id: "mpsv.cz:102", salary: "od 250 Kč/hod" },
    ]);
  });

  it("keeps the remaining days when one daily export fails", async () => {
    const download = vi.fn(async (url: string) => {
      if (url === MPSV_INDEX)
        return ["2026-12-03", "2026-12-04"]
          .map((d) => `<a href="volna-mista-prirustek-${d}.json.gz">x</a>`)
          .join("");
      if (url === MPSV_CITIES) return JSON.stringify(dictionary);
      if (url.includes("2026-12-04"))
        throw new Error("MPSV download exceeded the safety limit.");
      return JSON.stringify(batch(row(101)));
    });
    const hits = await runMpsv(5, () => true, now, download);
    expect(hits.map((o) => o.id)).toEqual(["mpsv.cz:101"]);
  });

  it("fails the source when every daily export fails", async () => {
    const download = vi.fn(async (url: string) => {
      if (url === MPSV_INDEX)
        return '<a href="volna-mista-prirustek-2026-12-04.json.gz">x</a>';
      if (url === MPSV_CITIES) return JSON.stringify(dictionary);
      throw new Error("MPSV download failed: HTTP 503");
    });
    await expect(runMpsv(5, () => true, now, download)).rejects.toThrow(
      "HTTP 503",
    );
  });
});

it("retains the reason for a rejected vacancy preview without retaining its text", () => {
  const [offer] = parseMpsvVacancies(
    [batch(row(101, { upresnujiciInformace: { cs: "Preview…" } }))],
    new Map(),
    now,
  );
  expect(offer).toMatchObject({
    descriptionText: null,
    descriptionIssue: "truncated",
  });
});
