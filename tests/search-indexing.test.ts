import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import {
  getSearchIndexingMap,
  isSearchIndexable,
  parseSearchIndexingRecord,
  SEARCH_INDEXING_PREFIX,
  searchIndexingFor,
  setSearchIndexing,
} from "@/lib/seo/search-indexing";

type Row = { key: string; value: unknown };

function fakeDb(initial: Row[] = []) {
  const rows = new Map(initial.map((row) => [row.key, row.value]));
  return {
    rows,
    appSetting: {
      findMany: vi.fn(async ({ where }: { where: { key: { startsWith: string } } }) =>
        [...rows.entries()]
          .filter(([key]) => key.startsWith(where.key.startsWith))
          .map(([key, value]) => ({ key, value }))),
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) =>
        rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null),
      upsert: vi.fn(async ({ where, create, update }: { where: { key: string }; create: Row; update: { value: unknown } }) => {
        rows.set(where.key, rows.has(where.key) ? update.value : create.value);
      }),
    },
  };
}

describe("search indexing decisions", () => {
  it("defaults to NOINDEX for missing or malformed records", () => {
    expect(parseSearchIndexingRecord(undefined).status).toBe("NOINDEX");
    expect(parseSearchIndexingRecord({ status: "MAYBE" }).status).toBe("NOINDEX");
    expect(searchIndexingFor(new Map(), "unknown-id").status).toBe("NOINDEX");
  });

  it("indexes only INDEXED translators with a unique page that are not policy-noindex", () => {
    expect(isSearchIndexable({ status: "INDEXED", hasUniquePage: true, slug: "jester-translator" })).toBe(true);
    expect(isSearchIndexable({ status: "INDEXED", hasUniquePage: false, slug: "jester-translator" })).toBe(false);
    expect(isSearchIndexable({ status: "CONTENT_PENDING", hasUniquePage: true, slug: "jester-translator" })).toBe(false);
    expect(isSearchIndexable({ status: "NOINDEX", hasUniquePage: true, slug: "jester-translator" })).toBe(false);
    expect(isSearchIndexable({ status: "INDEXED", hasUniquePage: true, slug: "cupcakke-translator" })).toBe(false);
  });

  it("reads stored decisions keyed by translator id", async () => {
    const db = fakeDb([
      { key: `${SEARCH_INDEXING_PREFIX}t1`, value: { status: "INDEXED", targetKeyword: "jester translator" } },
      { key: "other.setting", value: { status: "INDEXED" } },
    ]);
    const map = await getSearchIndexingMap(db as never);
    expect(map.size).toBe(1);
    expect(searchIndexingFor(map, "t1")).toMatchObject({ status: "INDEXED", targetKeyword: "jester translator" });
  });

  it("fails closed when decisions cannot be read", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const db = { appSetting: { findMany: vi.fn(async () => { throw new Error("db down"); }) } };
    const map = await getSearchIndexingMap(db as never);
    expect(searchIndexingFor(map, "t1").status).toBe("NOINDEX");
    error.mockRestore();
  });

  it("records the decision time only when the status changes and keeps other fields", async () => {
    const db = fakeDb();
    const first = await setSearchIndexing("t1", { status: "CONTENT_PENDING", targetKeyword: "jester translator", keywordVolume: "100-1K" }, db as never);
    expect(first.status).toBe("CONTENT_PENDING");
    expect(first.decidedAt).not.toBeNull();

    const sameStatus = await setSearchIndexing("t1", { note: "reviewed" }, db as never);
    expect(sameStatus.decidedAt).toBe(first.decidedAt);
    expect(sameStatus).toMatchObject({ status: "CONTENT_PENDING", targetKeyword: "jester translator", keywordVolume: "100-1K", note: "reviewed" });

    await expect(setSearchIndexing("t1", { status: "LIVE" as never }, db as never)).rejects.toThrow("Unknown search indexing status");
  });
});
