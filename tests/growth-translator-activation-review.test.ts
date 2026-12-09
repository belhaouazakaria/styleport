import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import { translatorActivationSchema } from "@/lib/growth/approvals/contracts";
import { discordReviewCard } from "@/lib/growth/discord/outbox";

const snapshot = {
  action: "ACTIVATE_TRANSLATOR" as const,
  translatorId: "tr1",
  contentChecksum: "a".repeat(64),
  name: "Dramatic Aristocrat Translator",
  slug: "dramatic-aristocrat-translator",
  shortDescription: "Turn plain text into aristocratic drama.",
  category: "Fun & Creative",
  modes: ["Classic", "Extra dramatic"],
  seoTitle: "Dramatic Aristocrat Translator | SayTwist",
  seoDescription: "Rewrite any text in a flamboyant Victorian aristocratic voice.",
  exampleOriginal: "Can you pass the salt?",
  exampleTransformed: "Pray, would you be so kind as to bestow the salt upon me?",
  promptPreview: "Translate the input text into a flamboyant aristocratic style.",
  readiness: "READY" as const,
  adminUrl: "https://saytwist.com/admin/translators",
  publicUrl: "https://saytwist.com/translators/dramatic-aristocrat-translator",
};
const review = (over: Partial<{ status: string; snap: unknown }> = {}) => ({
  id: "req1", snapshot: over.snap ?? snapshot, status: over.status ?? "PENDING", expiresAt: new Date(Date.now() + 1e6),
});

describe("translator activation Discord review", () => {
  it("accepts only the strict snapshot", () => {
    expect(translatorActivationSchema.safeParse(snapshot).success).toBe(true);
    expect(translatorActivationSchema.safeParse({ ...snapshot, extra: 1 }).success).toBe(false);
  });
  it("renders the data and Activate / Keep buttons while pending", () => {
    const card = discordReviewCard(review());
    const text = JSON.stringify(card);
    expect(text).toContain("Dramatic Aristocrat Translator");
    expect(text).toContain("Can you pass the salt?");
    const buttons = (card as { components: Array<{ components: Array<{ custom_id: string; disabled: boolean }> }> }).components[0].components;
    expect(buttons.map(b => b.custom_id)).toEqual(["growth:req1:APPROVE", "growth:req1:REJECT"]);
    expect(buttons.every(b => b.disabled === false)).toBe(true);
  });
  it("disables the buttons and shows the live link once approved", () => {
    const card = discordReviewCard(review({ status: "APPROVED" })) as { components: Array<{ components: Array<{ disabled: boolean }> }> };
    expect(card.components[0].components.every(b => b.disabled)).toBe(true);
    expect(JSON.stringify(card)).toContain("Live: https://saytwist.com/translators/dramatic-aristocrat-translator");
  });
  it("has no activate button when the draft needs editing first", () => {
    const card = discordReviewCard(review({ snap: { ...snapshot, readiness: "NEEDS_EDITING" } })) as { components: unknown[] };
    expect(card.components).toEqual([]);
  });
});

describe("translator review kind fits the database CHECK", () => {
  it("uses only a kind allowed by approval_kind (migrations are operator-gated)", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync("prisma/migrations/20261115120000_growth_unified_approvals/migration.sql", "utf8");
    const allowed = /"approval_kind" CHECK \("kind" IN \(([^)]*)\)\)/.exec(sql)![1].match(/'([A-Z_]+)'/g)!.map(x => x.replaceAll("'", ""));
    const source = readFileSync("lib/growth/approvals/service.ts", "utf8");
    const block = source.slice(source.indexOf("export async function createTranslatorActivationReview"));
    const kind = /kind: "([A-Z_]+)"/.exec(block)![1];
    expect(allowed).toContain(kind);
  });
});
