/**
 * Helpers for Google Ads Keyword Planner data used by the search indexing
 * admin page. Pure functions so they can be tested without a database.
 */

/** Lowercase, drop apostrophes and punctuation, collapse spaces. */
export function normalizeKeyword(value: string) {
  return value
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The phrase a translator page targets by default: its name, ending in "translator". */
export function defaultTargetKeyword(name: string) {
  const base = normalizeKeyword(name);
  if (!base) return "";
  const withSuffix = /\btranslator$/.test(base) ? base : `${base} translator`;
  return withSuffix.replace(/\btranslator translator$/, "translator");
}

/**
 * Normalizes a monthly-searches value to a short label:
 * "1K – 10K" -> "1K-10K", "1,000" -> "1000", "" / "-" -> null.
 */
export function normalizeVolume(value: string | null | undefined): string | null {
  const raw = (value ?? "").replace(/ /g, " ").trim();
  if (!raw || raw === "-" || raw === "—" || raw === "--") return null;
  const range = raw.match(/^([\d.,]+\s*[KkMm]?)\s*[–—-]\s*([\d.,]+\s*[KkMm]?)$/);
  if (range) return `${compactNumber(range[1])}-${compactNumber(range[2])}`;
  if (/^[\d.,]+\s*[KkMm]?$/.test(raw)) return compactNumber(raw);
  return null;
}

function compactNumber(value: string) {
  return value.replace(/[\s,]/g, "").toUpperCase();
}

function toNumber(value: string) {
  const match = value.match(/^([\d.]+)([KM]?)$/);
  if (!match) return 0;
  const base = Number(match[1]);
  return match[2] === "M" ? base * 1_000_000 : match[2] === "K" ? base * 1_000 : base;
}

/** A sortable number for a volume label: ranges use their upper bound. */
export function volumeSortValue(volume: string | null | undefined) {
  if (!volume) return -1;
  const [low, high] = volume.split("-");
  return high ? toNumber(high) : toNumber(low);
}

/** Decodes an uploaded export: Keyword Planner writes UTF-16 LE with a BOM. */
export function decodeKeywordPlannerBytes(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  const text = new TextDecoder("utf-8").decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function splitLine(line: string, delimiter: string) {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === "\"" && line[i + 1] === "\"") {
        current += "\"";
        i += 1;
      } else if (char === "\"") {
        quoted = false;
      } else {
        current += char;
      }
    } else if (char === "\"") {
      quoted = true;
    } else if (char === delimiter) {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}

export interface KeywordPlannerRow {
  keyword: string;
  volume: string | null;
}

export class KeywordPlannerParseError extends Error {}

/**
 * Parses a Keyword Planner export (tab-separated, possibly with title lines
 * before the header) or a simple CSV with "Keyword" and
 * "Avg. monthly searches" columns.
 */
export function parseKeywordPlannerExport(text: string): KeywordPlannerRow[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((line) => line.trim());
  const headerIndex = lines.findIndex((line) => /(^|[\t,"])\s*keyword\s*([\t,"]|$)/i.test(line));
  if (headerIndex < 0) throw new KeywordPlannerParseError("No \"Keyword\" column found. Export from Keyword Planner and upload the file as is.");
  const header = lines[headerIndex];
  const delimiter = header.includes("\t") ? "\t" : ",";
  const columns = splitLine(header, delimiter).map((cell) => cell.toLowerCase());
  const keywordColumn = columns.findIndex((cell) => cell === "keyword");
  const volumeColumn = columns.findIndex((cell) => cell.startsWith("avg. monthly searches") || cell.startsWith("avg monthly searches"));
  if (keywordColumn < 0 || volumeColumn < 0) {
    throw new KeywordPlannerParseError("The file needs \"Keyword\" and \"Avg. monthly searches\" columns.");
  }

  const byKeyword = new Map<string, KeywordPlannerRow>();
  for (const line of lines.slice(headerIndex + 1)) {
    const cells = splitLine(line, delimiter);
    const keyword = normalizeKeyword(cells[keywordColumn] ?? "");
    if (!keyword) continue;
    byKeyword.set(keyword, { keyword, volume: normalizeVolume(cells[volumeColumn]) });
  }
  return [...byKeyword.values()];
}
