import { createHash } from "node:crypto";
import { z } from "zod";

export const pinReviewSnapshotSchema = z
  .object({
    title: z.string().min(1).max(100),
    description: z.string().min(1).max(1000),
    assetUrl: z.url(),
    assetChecksum: z.string().regex(/^[a-f0-9]{64}$/),
    contentHash: z.string().max(64),
    revision: z.number().int().positive(),
    destinationUrl: z.url(),
    accountId: z.string().min(1).max(191),
    accountName: z.string().min(1).max(191),
    boardId: z.string().min(1).max(191),
    boardName: z.string().min(1).max(191),
    scheduledAt: z.iso.datetime(),
    destinationDomain: z
      .enum(["saytwist.com", "translator.whattypeof.com"])
      .optional(),
    reason: z.string().min(1).max(1000),
    risks: z.string().min(1).max(1000),
    estimatedCostCents: z.number().int().nonnegative(),
  })
  .strict();
export type PinReviewSnapshot = z.infer<typeof pinReviewSnapshotSchema>;

// Canonical keys avoid JSONB key ordering changing the evidence checksum.
export function evidenceChecksum(value: unknown): string {
  const canonical = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canonical)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, x]) => [k, canonical(x)]),
          )
        : v;
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}
/** Owner review that activates a Growth-created draft translator. */
export const translatorActivationSchema = z
  .object({
    action: z.literal("ACTIVATE_TRANSLATOR"),
    translatorId: z.string().min(1).max(191),
    contentChecksum: z.string().regex(/^[a-f0-9]{64}$/),
    name: z.string().min(1).max(120),
    slug: z.string().min(1).max(80),
    shortDescription: z.string().max(260),
    category: z.string().max(120),
    modes: z.array(z.string().max(80)).max(4),
    seoTitle: z.string().max(180),
    seoDescription: z.string().max(320),
    exampleOriginal: z.string().max(300),
    exampleTransformed: z.string().max(300),
    promptPreview: z.string().max(300),
    readiness: z.enum(["READY", "NEEDS_EDITING"]),
    adminUrl: z.string().max(300),
    publicUrl: z.string().max(300),
  })
  .strict();
export type TranslatorActivationSnapshot = z.infer<typeof translatorActivationSchema>;
export const reviewDecisionSchema = z
  .object({
    requestId: z.string().min(1).max(191),
    action: z.enum(["APPROVE", "REJECT"]),
    snapshotChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export const budgetChangeSchema = z
  .object({
    action: z.literal("CHANGE_AI_BUDGET"),
    configVersion: z.number().int().nonnegative(),
    before: z
      .object({
        dailyCents: z.number().int().nonnegative(),
        monthlyCents: z.number().int().nonnegative(),
        imagesPerDay: z.number().int().nonnegative(),
      })
      .strict(),
    after: z
      .object({
        dailyCents: z.number().int().min(0).max(100000),
        monthlyCents: z.number().int().min(0).max(3000000),
        imagesPerDay: z.number().int().min(0).max(100),
      })
      .strict(),
    reason: z.string().min(1).max(1000),
    benefits: z.string().min(1).max(1000),
    risks: z.string().min(1).max(1000),
  })
  .strict();
