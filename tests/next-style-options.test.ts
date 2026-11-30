import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { translator: { findMany } } }));

import { getNextStyleOptions } from "@/lib/data/translators";
import { SITEMAP_KEEP_SLUGS } from "@/lib/seo/sitemap-keep";

const rows = Array.from(SITEMAP_KEEP_SLUGS)
  .sort()
  .map((slug) => ({ slug, name: slug }));

describe("getNextStyleOptions", () => {
  beforeEach(() => findMany.mockResolvedValue(rows));

  it("only offers proven keep-list pages, never the current one, and rotates by page", async () => {
    const a = await getNextStyleOptions(rows[0].slug);
    const b = await getNextStyleOptions(rows[10].slug);
    expect(a).toHaveLength(6);
    expect(a.some((item) => item.slug === rows[0].slug)).toBe(false);
    expect(a.every((item) => SITEMAP_KEEP_SLUGS.has(item.slug))).toBe(true);
    expect(a.map((item) => item.slug)).not.toEqual(b.map((item) => item.slug));
    expect(await getNextStyleOptions(rows[0].slug)).toEqual(a);
  });
});
