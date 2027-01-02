import {
  CollectionStopped,
  countRequest,
  recordSourceError,
} from "../source-work.js";
import { gunzipSync } from "node:zlib";
import { load } from "cheerio";
import { log } from "apify";
import { descriptionFields } from "../description.js";
import type { JobOffer } from "../types.js";

export const MPSV_INDEX =
  "https://data.mpsv.cz/od/soubory/volna-mista-prirustek/";
export const MPSV_CITIES =
  "https://data.mpsv.cz/od/soubory/ciselniky/obce.json";
const MPSV_DETAIL =
  "https://www.uradprace.cz/web/cz/volna-mista-v-cr#/volna-mista-detail/";
const MAX_BYTES = 20 * 1024 * 1024;
// Daily increment exports are fat (the 1 Jan 2027 file is 55 MB of JSON for
// 12k rows), so exports get a higher decoded cap and are fetched as .json.gz
// (4.6 MB on the wire for that file) instead of plain .json.
const EXPORT_MAX_BYTES = 128 * 1024 * 1024;
const DAY_MS = 86_400_000;

type Obj = Record<string, unknown>;
const obj = (x: unknown): Obj =>
  x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Obj) : {};
const str = (x: unknown): string =>
  typeof x === "string" ? x.replace(/\s+/gu, " ").trim() : "";
function rows(x: unknown): Obj[] {
  const list = obj(x).polozky;
  if (!Array.isArray(list))
    throw new Error("MPSV data do not contain a polozky array.");
  return list.map(obj);
}

export function recentMpsvFiles(html: string, now: Date): string[] {
  const $ = load(html);
  const cutoff = new Date(now.getTime() - 4 * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const dates = new Set<string>();
  $("a[href]").each((_, link) => {
    const name = $(link).attr("href") ?? "";
    const match =
      /^volna-mista-prirustek-(\d{4}-\d{2}-\d{2})\.json(?:\.gz)?$/.exec(name);
    if (match && match[1] >= cutoff && match[1] <= today) dates.add(match[1]);
  });
  // Oldest to newest so equal timestamps can be resolved using the later export.
  return [...dates]
    .sort()
    .slice(-3)
    .map(
      (date) =>
        new URL(`volna-mista-prirustek-${date}.json.gz`, MPSV_INDEX).href,
    );
}

export function parseMpsvCities(json: unknown): Map<string, string> {
  const names = new Map<string, string>();
  for (const row of rows(json)) {
    const id = str(row.id);
    const name = str(obj(row.nazev).cs);
    if (/^Obec\/\d+$/.test(id) && name) names.set(id, name);
  }
  return names;
}

function locationOf(
  place: Obj,
  names: ReadonlyMap<string, string>,
): string | null {
  if (str(obj(place.typMistaVykonuPrace).id) === "TypMistaVykonuPrace/celaCR")
    return "Česko";
  const ids = [str(obj(place.obec).id)];
  if (Array.isArray(place.pracoviste)) {
    for (const entry of place.pracoviste)
      ids.push(str(obj(obj(obj(entry).adresa).obec).id));
  }
  return (
    [...new Set(ids.map((id) => names.get(id)).filter(Boolean))].join(", ") ||
    null
  );
}

function salaryOf(row: Obj): string | null {
  const amount = (x: unknown) =>
    typeof x === "number" && Number.isFinite(x) && x > 0 ? x : null;
  const min = amount(row.mesicniMzdaOd);
  const max = amount(row.mesicniMzdaDo);
  const fmt = (n: number) => n.toLocaleString("cs-CZ");
  const unit = str(obj(row.typMzdy).id);
  const suffix =
    unit === "TypMzdy/mesic" ? "/měsíc" : unit === "TypMzdy/hod" ? "/hod" : "";
  if (min !== null && max !== null)
    return min <= max ? `${fmt(min)}–${fmt(max)} Kč${suffix}` : null;
  if (min !== null) return `od ${fmt(min)} Kč${suffix}`;
  return max !== null ? `do ${fmt(max)} Kč${suffix}` : null;
}

function isIctOrData(row: Obj, title: string): boolean {
  const occupation = str(obj(row.profeseCzIsco).id);
  const folded = title.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return (
    /^CzIsco\/25\d{0,3}$/.test(occupation) ||
    /\b(?:data (?:analyst|engineer|scientist)|datov[a-z]* (?:analytik|analyticka|inzenyr)[a-z]*|bi analyst|power bi|dwh)\b/.test(
      folded,
    )
  );
}

export function parseMpsvVacancies(
  exports: unknown[],
  cities: ReadonlyMap<string, string>,
  now: Date,
): JobOffer[] {
  const latest = new Map<number, { row: Obj; updated: number }>();
  for (const batch of exports) {
    for (const row of rows(batch)) {
      const id = row.portalId;
      const updated = Date.parse(str(row.datumZmeny));
      if (
        typeof id !== "number" ||
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        !Number.isFinite(updated)
      )
        continue;
      const previous = latest.get(id);
      if (!previous || previous.updated <= updated)
        latest.set(id, { row, updated });
    }
  }

  return [...latest.entries()]
    .sort(([, a], [, b]) => b.updated - a.updated)
    .flatMap(([id, { row }]): JobOffer[] => {
      const state = str(obj(row.typZmenyOpenData).id);
      const visibility = str(obj(row.zverejnovat).id);
      const end = Date.parse(str(row.expirace));
      if (
        !["TypyZmenOpenData/novy", "TypyZmenOpenData/zmeneny"].includes(
          state,
        ) ||
        !["ZverejnovatVpm/ano", "ZverejnovatVpm/anoeu"].includes(visibility) ||
        typeof row.pocetMist !== "number" ||
        row.pocetMist <= 0 ||
        (Number.isFinite(end) && end <= now.getTime())
      )
        return [];
      const title = str(obj(row.pozadovanaProfese).cs);
      if (!title || !isIctOrData(row, title)) return [];

      return [
        {
          id: `mpsv.cz:${id}`,
          source: "mpsv.cz",
          title,
          company: str(obj(row.zamestnavatel).nazev) || null,
          location: locationOf(obj(row.mistoVykonuPrace), cities),
          salary: salaryOf(row),
          url: `${MPSV_DETAIL}${id}`,
          query: "ICT / Data",
          ...descriptionFields({
            description_text: obj(row.upresnujiciInformace).cs,
          }),
          scrapedAt: now.toISOString(),
        },
      ];
    });
}

async function fetchBoundedBytes(
  url: string,
  maxBytes: number,
): Promise<Buffer> {
  countRequest("listing");
  const response = await fetch(url, {
    signal: AbortSignal.timeout(45_000),
    redirect: "error",
  });
  if (!response.ok || !response.body)
    throw new Error(`MPSV download failed: HTTP ${response.status}`);
  const reader = response.body.getReader();
  const parts: Buffer[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new Error(
          `MPSV download exceeded the ${Math.round(maxBytes / 1024 / 1024)} MiB safety limit.`,
        );
      }
      parts.push(Buffer.from(value));
    }
    return Buffer.concat(parts);
  } finally {
    reader.releaseLock();
  }
}

async function fetchBoundedText(url: string): Promise<string> {
  return (await fetchBoundedBytes(url, MAX_BYTES)).toString("utf8");
}

async function fetchExportText(url: string): Promise<string> {
  // The server marks .json.gz as Content-Encoding: gzip, so fetch usually
  // hands over decoded JSON; if it ever stops doing that, the gzip magic
  // bytes tell us to decompress ourselves, under the same decoded cap.
  const bytes = await fetchBoundedBytes(url, EXPORT_MAX_BYTES);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b)
    return gunzipSync(bytes, { maxOutputLength: EXPORT_MAX_BYTES }).toString(
      "utf8",
    );
  return bytes.toString("utf8");
}

const downloadMpsv = (url: string): Promise<string> =>
  url.endsWith(".json.gz") ? fetchExportText(url) : fetchBoundedText(url);

export async function runMpsv(
  maxItems: number,
  accepts: (offer: JobOffer) => boolean,
  now = new Date(),
  download = downloadMpsv,
): Promise<JobOffer[]> {
  const files = recentMpsvFiles(await download(MPSV_INDEX), now);
  if (!files.length) return [];
  const cities = parseMpsvCities(
    JSON.parse(await download(MPSV_CITIES)) as unknown,
  );
  if (!cities.size) throw new Error("MPSV municipality dictionary is empty.");
  const exports: unknown[] = [];
  let lastError: unknown;
  for (const url of files) {
    try {
      exports.push(JSON.parse(await download(url)) as unknown);
    } catch (error) {
      // One oversized or broken daily export must not lose the whole source;
      // the remaining days still carry their changes.
      if (error instanceof CollectionStopped) throw error;
      lastError = error;
      log.warning(
        `mpsv.cz: export ${url.split("/").pop()} failed: ${recordSourceError(error)}`,
      );
    }
  }
  if (!exports.length && lastError) throw lastError;
  return parseMpsvVacancies(exports, cities, now)
    .filter(accepts)
    .slice(0, maxItems);
}
