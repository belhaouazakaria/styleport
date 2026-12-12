import { describe, expect, it } from "vitest";

import {
  decodeKeywordPlannerBytes,
  defaultTargetKeyword,
  KeywordPlannerParseError,
  normalizeKeyword,
  normalizeVolume,
  parseKeywordPlannerExport,
  volumeSortValue,
} from "@/lib/seo/keyword-planner";

describe("keyword helpers", () => {
  it("normalizes keywords and builds default target keywords", () => {
    expect(normalizeKeyword("1800’s English  Translator!")).toBe("1800s english translator");
    expect(defaultTargetKeyword("Jester")).toBe("jester translator");
    expect(defaultTargetKeyword("Opposite Translator Translator")).toBe("opposite translator");
    expect(defaultTargetKeyword("Comedy Bender")).toBe("comedy bender translator");
  });

  it("normalizes volume ranges and numbers", () => {
    expect(normalizeVolume("1K – 10K")).toBe("1K-10K");
    expect(normalizeVolume("10 - 100")).toBe("10-100");
    expect(normalizeVolume("1,000")).toBe("1000");
    expect(normalizeVolume("—")).toBeNull();
    expect(normalizeVolume("")).toBeNull();
    expect(normalizeVolume("n/a")).toBeNull();
  });

  it("sorts volumes by their upper bound", () => {
    expect(volumeSortValue("10K-100K")).toBe(100_000);
    expect(volumeSortValue("100-1K")).toBe(1_000);
    expect(volumeSortValue("500")).toBe(500);
    expect(volumeSortValue("0")).toBe(0);
    expect(volumeSortValue(null)).toBe(-1);
    expect(volumeSortValue("1K-10K")).toBeGreaterThan(volumeSortValue("100-1K"));
  });
});

describe("Keyword Planner export parsing", () => {
  const exportText = [
    "Keyword Stats 2026-12-12 at 14_03_11",
    "December 1, 2025 - November 30, 2026",
    "Keyword\tCurrency\tSegmentation\tAvg. monthly searches\tThree month change\tCompetition",
    "jester translator\tUSD\t\t100 – 1K\t0%\tLow",
    "Shakespearean English Translator\tUSD\t\t10K – 100K\t+900%\tLow",
    "40 iq translator\tUSD\t\t—\t\t",
  ].join("\r\n");

  it("reads a UTF-16 tab-separated export with title lines", () => {
    const utf16 = new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array([...exportText].map((c) => c.charCodeAt(0))).buffer)]);
    const decoded = decodeKeywordPlannerBytes(utf16);
    expect(parseKeywordPlannerExport(decoded)).toEqual([
      { keyword: "jester translator", volume: "100-1K" },
      { keyword: "shakespearean english translator", volume: "10K-100K" },
      { keyword: "40 iq translator", volume: null },
    ]);
  });

  it("reads a plain CSV with quoted cells", () => {
    const csv = "\"Keyword\",\"Avg. monthly searches\"\n\"emoji translator\",\"1,000\"\n\"mom translator\",\"10 – 100\"";
    expect(parseKeywordPlannerExport(csv)).toEqual([
      { keyword: "emoji translator", volume: "1000" },
      { keyword: "mom translator", volume: "10-100" },
    ]);
  });

  it("rejects files without the needed columns", () => {
    expect(() => parseKeywordPlannerExport("name,count\njester,10")).toThrow(KeywordPlannerParseError);
    expect(() => parseKeywordPlannerExport("Keyword,Competition\njester,Low")).toThrow(KeywordPlannerParseError);
  });
});
