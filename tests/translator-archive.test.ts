import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const settings = new Map<string, unknown>();
  const translators = new Map<string, { isActive: boolean; archivedAt: Date | null }>();
  return {
    settings,
    translators,
    prisma: {
      appSetting: { findUnique: async ({ where }: { where: { key: string } }) => (settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null) },
      translator: { findUnique: async ({ where }: { where: { slug: string } }) => translators.get(where.slug) ?? null },
    },
  };
});
vi.mock("@/lib/prisma", () => ({ prisma: db.prisma }));

import { pickRedirectTarget, resolveTranslatorRedirect, translatorRedirectKey } from "@/lib/seo/translator-archive";

const kept = [
  { slug: "medieval-knight-speaking-style-translator", name: "Medieval Knight Speaking Style", categorySlugs: ["historical", "roleplay"], recentUses: 300 },
  { slug: "shakespearean-english-translator", name: "Shakespearean English", categorySlugs: ["historical"], recentUses: 900 },
  { slug: "gen-z-slang-translator", name: "Gen Z Slang", categorySlugs: ["casual"], recentUses: 400 },
  { slug: "sarcastic-translator", name: "Sarcastic", categorySlugs: ["funny"], recentUses: 200 },
];

describe("redirect target", () => {
  it("prefers the kept translator with the closest name", () => {
    expect(pickRedirectTarget({ id: "x", slug: "medieval-peasant-translator", name: "Medieval Peasant", categorySlugs: ["historical"] }, kept))
      .toBe("medieval-knight-speaking-style-translator");
    expect(pickRedirectTarget({ id: "x", slug: "gen-alpha-slang-translator", name: "Gen Alpha Slang", categorySlugs: ["social"] }, kept))
      .toBe("gen-z-slang-translator");
  });

  it("never redirects to an unrelated translator just because the category matches", () => {
    expect(pickRedirectTarget({ id: "x", slug: "victorian-butler-translator", name: "Victorian Butler", categorySlugs: ["historical"] }, kept)).toBeNull();
    expect(pickRedirectTarget({ id: "x", slug: "zomi-translator", name: "Zomi", categorySlugs: ["casual"] }, kept)).toBeNull();
  });

  it("ignores generic words such as english, slang or speaking", () => {
    expect(pickRedirectTarget({ id: "x", slug: "emoji-to-english-translator", name: "Emoji to English", categorySlugs: ["historical"] }, kept)).toBeNull();
    expect(pickRedirectTarget({ id: "x", slug: "gen-a-slang-translator", name: "Gen A Slang", categorySlugs: ["casual"] }, kept)).toBe("gen-z-slang-translator");
  });

  it("returns null when nothing is related", () => {
    expect(pickRedirectTarget({ id: "x", slug: "pirate-translator", name: "Pirate", categorySlugs: ["marketing"] }, kept)).toBeNull();
  });
});

describe("resolving redirects", () => {
  beforeEach(() => {
    db.settings.clear();
    db.translators.clear();
  });

  it("returns null for slugs that were never redirected", async () => {
    expect(await resolveTranslatorRedirect("unknown-translator")).toBeNull();
  });

  it("follows a redirect to an active translator and through chains", async () => {
    db.settings.set(translatorRedirectKey("a-translator"), { to: "b-translator" });
    db.settings.set(translatorRedirectKey("b-translator"), { to: "c-translator" });
    db.translators.set("b-translator", { isActive: false, archivedAt: new Date() });
    db.translators.set("c-translator", { isActive: true, archivedAt: null });
    expect(await resolveTranslatorRedirect("a-translator")).toBe("/translators/c-translator");
  });

  it("sends visitors to the directory when the target is gone or empty", async () => {
    db.settings.set(translatorRedirectKey("a-translator"), { to: "" });
    expect(await resolveTranslatorRedirect("a-translator")).toBe("/translators");
    db.settings.set(translatorRedirectKey("b-translator"), { to: "missing-translator" });
    expect(await resolveTranslatorRedirect("b-translator")).toBe("/translators");
  });
});
