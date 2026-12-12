import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const settings = new Map<string, unknown>();
  const translators: Array<{ id: string; slug: string; name: string; createdAt: Date; editorialDrafts: Array<{ payload: unknown }> }> = [];
  return {
    settings,
    translators,
    prisma: {
      translator: {
        findMany: async ({ where }: { where?: { id?: { in: string[] } } }) =>
          translators.filter((row) => !where?.id || where.id.in.includes(row.id)),
      },
      appSetting: {
        findMany: async ({ where }: { where: { key: { startsWith: string } } }) =>
          [...settings.entries()].filter(([key]) => key.startsWith(where.key.startsWith)).map(([key, value]) => ({ key, value })),
        findUnique: async ({ where }: { where: { key: string } }) =>
          settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null,
        upsert: async ({ where, create, update }: { where: { key: string }; create: { value: unknown }; update: { value: unknown } }) => {
          settings.set(where.key, settings.has(where.key) ? update.value : create.value);
        },
      },
    },
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: db.prisma }));
vi.mock("@/lib/translator-page", () => ({
  parseTranslatorPage: (value: unknown) => (value && typeof value === "object" ? value : null),
}));

import {
  applySearchIndexingDecision,
  importKeywordPlannerVolumes,
  planSearchIndexingDecision,
  WEEKLY_INDEX_CAP,
} from "@/lib/seo/search-indexing-admin";
import { getSearchIndexing, invalidateSearchIndexingCache, SEARCH_INDEXING_PREFIX } from "@/lib/seo/search-indexing";

const withPage = [{ payload: { page: { kicker: "x" } } }];

function addTranslator(id: string, slug: string, name: string, unique: boolean) {
  db.translators.push({ id, slug, name, createdAt: new Date("2026-12-01T00:00:00Z"), editorialDrafts: unique ? withPage : [] });
}

beforeEach(() => {
  invalidateSearchIndexingCache();
  db.settings.clear();
  db.translators.length = 0;
});

describe("indexing decision rules", () => {
  it("indexes straight away only with a unique page, otherwise waits for content", () => {
    expect(planSearchIndexingDecision("index", { slug: "jester-translator", hasUniquePage: true })).toEqual({ to: "INDEXED" });
    expect(planSearchIndexingDecision("index", { slug: "mom-translator", hasUniquePage: false })).toEqual({ to: "CONTENT_PENDING" });
    expect(planSearchIndexingDecision("index", { slug: "cupcakke-translator", hasUniquePage: true })).toEqual({ error: "POLICY_LOCKED" });
    expect(planSearchIndexingDecision("keep_noindex", { slug: "mom-translator", hasUniquePage: false })).toEqual({ to: "NOINDEX" });
    expect(planSearchIndexingDecision("revert_noindex", { slug: "jester-translator", hasUniquePage: true })).toEqual({ to: "NOINDEX" });
  });

  it("applies decisions with an audit trail and refuses policy-locked slugs", async () => {
    addTranslator("t1", "jester-translator", "Jester", true);
    addTranslator("t2", "mom-translator", "Mom", false);
    addTranslator("t3", "cupcakke-translator", "Cupcakke", true);

    const result = await applySearchIndexingDecision({ translatorIds: ["t1", "t2", "t3"], action: "index", by: "admin@example.com" });
    expect(result.status).toBe("APPLIED");
    expect(result.outcomes.map((outcome) => [outcome.slug, outcome.to, outcome.error ?? null])).toEqual([
      ["jester-translator", "INDEXED", null],
      ["mom-translator", "CONTENT_PENDING", null],
      ["cupcakke-translator", null, "POLICY_LOCKED"],
    ]);

    const jester = await getSearchIndexing("t1", db.prisma as never);
    expect(jester).toMatchObject({ status: "INDEXED", decidedBy: "admin@example.com" });
    expect(jester.reviewedAt).not.toBeNull();
    expect(jester.history[0]).toMatchObject({ from: "NOINDEX", to: "INDEXED", by: "admin@example.com" });
    expect(db.settings.has(`${SEARCH_INDEXING_PREFIX}t3`)).toBe(false);
  });

  it("marks keep-noindex as reviewed without changing the status", async () => {
    addTranslator("t1", "mom-translator", "Mom", false);
    await applySearchIndexingDecision({ translatorIds: ["t1"], action: "keep_noindex", by: null });
    const record = await getSearchIndexing("t1", db.prisma as never);
    expect(record.status).toBe("NOINDEX");
    expect(record.reviewedAt).not.toBeNull();
    expect(record.history).toEqual([]);
  });

  it("asks for confirmation before going over the weekly cap", async () => {
    const ids = Array.from({ length: WEEKLY_INDEX_CAP + 1 }, (_, index) => `t${index}`);
    ids.forEach((id) => addTranslator(id, `${id}-translator`, id, true));

    const blocked = await applySearchIndexingDecision({ translatorIds: ids, action: "index", by: null });
    expect(blocked.status).toBe("NEEDS_CONFIRMATION");
    expect(db.settings.size).toBe(0);

    const confirmed = await applySearchIndexingDecision({ translatorIds: ids, action: "index", by: null, confirmOverCap: true });
    expect(confirmed.status).toBe("APPLIED");
    expect(confirmed.weeklyIndexed).toBe(WEEKLY_INDEX_CAP + 1);
  });

  it("does not count pages that wait for content against the cap", async () => {
    const ids = Array.from({ length: WEEKLY_INDEX_CAP + 5 }, (_, index) => `t${index}`);
    ids.forEach((id) => addTranslator(id, `${id}-translator`, id, false));
    const result = await applySearchIndexingDecision({ translatorIds: ids, action: "index", by: null });
    expect(result.status).toBe("APPLIED");
  });
});

describe("Keyword Planner import", () => {
  const file = "Keyword\tAvg. monthly searches\njester translator\t100 – 1K\nmom translator\t—\nunknown thing translator\t10 – 100\n";

  it("previews matches without writing, then applies", async () => {
    addTranslator("t1", "jester-translator", "Jester", true);
    addTranslator("t2", "mom-translator", "Mom", false);

    const preview = await importKeywordPlannerVolumes({ text: file, apply: false, by: null });
    expect(preview.changes.map((change) => [change.slug, change.to])).toEqual([
      ["jester-translator", "100-1K"],
      ["mom-translator", "0"],
    ]);
    expect(preview.unmatchedKeywords).toEqual(["unknown thing translator"]);
    expect(db.settings.size).toBe(0);

    await importKeywordPlannerVolumes({ text: file, apply: true, by: null });
    expect((await getSearchIndexing("t1", db.prisma as never)).keywordVolume).toBe("100-1K");
    expect((await getSearchIndexing("t2", db.prisma as never)).keywordVolume).toBe("0");

    const again = await importKeywordPlannerVolumes({ text: file, apply: false, by: null });
    expect(again.changes).toEqual([]);
    expect(again.unchanged).toBe(2);
  });
});
