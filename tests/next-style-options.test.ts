import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { translator: { findMany } } }));
vi.mock("@/lib/seo/translator-listing", () => ({
  listedTranslatorWhere: async () => ({ id: { in: ["listed"] } }),
  getTranslatorListingSafe: async () => ({ listedIds: [], listedSet: new Set(), recentUses: new Map(), uniquePageIds: new Set(), details: new Map() }),
}));

import { getNextStyleOptions } from "@/lib/data/translators";

const rows = Array.from({ length: 20 }, (_, index) => `style-${String(index).padStart(2, "0")}-translator`).map((slug) => ({ slug, name: slug }));

describe("getNextStyleOptions", () => {
  beforeEach(() => findMany.mockResolvedValue(rows));

  it("only offers listed translators, never the current one, and rotates by page", async () => {
    const a = await getNextStyleOptions(rows[0].slug);
    const b = await getNextStyleOptions(rows[10].slug);
    expect(findMany.mock.calls[0][0].where).toMatchObject({ id: { in: ["listed"] } });
    expect(a).toHaveLength(6);
    expect(a.some((item) => item.slug === rows[0].slug)).toBe(false);
    expect(a.map((item) => item.slug)).not.toEqual(b.map((item) => item.slug));
    expect(await getNextStyleOptions(rows[0].slug)).toEqual(a);
  });
});
