import { prisma } from "@/lib/prisma";

import type { ParsedPushSubscription } from "./endpoint";

/**
 * Web push subscriptions live in a small table that is created idempotently
 * here instead of through a Prisma migration: the production deploy pipeline
 * pins an exact migration set, and an additive, self-contained table must not
 * be able to block a release. Every statement is parameterised.
 */
let tableReady: Promise<void> | null = null;

export function ensurePushTable(): Promise<void> {
  tableReady ??= prisma
    .$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "WebPushSubscription" (
        "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text,
        "endpoint" text NOT NULL UNIQUE,
        "p256dh" text NOT NULL,
        "auth" text NOT NULL,
        "host" varchar(120) NOT NULL DEFAULT '',
        "platform" varchar(16) NOT NULL DEFAULT 'OTHER',
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "lastSentAt" timestamptz,
        "failureCount" integer NOT NULL DEFAULT 0,
        "disabledAt" timestamptz
      )`,
    )
    .then(() => undefined)
    .catch((error) => {
      tableReady = null;
      throw error;
    });
  return tableReady;
}

export type PushPlatform = "ANDROID" | "IOS" | "DESKTOP" | "OTHER";

export function detectPlatform(userAgent: string | null): PushPlatform {
  const ua = userAgent || "";
  if (/iPhone|iPad|iPod/i.test(ua)) return "IOS";
  if (/Android/i.test(ua)) return "ANDROID";
  if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return "DESKTOP";
  return "OTHER";
}

export async function saveSubscription(input: ParsedPushSubscription & { host: string; platform: PushPlatform }) {
  await ensurePushTable();
  await prisma.$executeRaw`
    INSERT INTO "WebPushSubscription" ("endpoint","p256dh","auth","host","platform")
    VALUES (${input.endpoint}, ${input.p256dh}, ${input.auth}, ${input.host.slice(0, 120)}, ${input.platform})
    ON CONFLICT ("endpoint") DO UPDATE SET
      "p256dh" = EXCLUDED."p256dh", "auth" = EXCLUDED."auth", "host" = EXCLUDED."host",
      "platform" = EXCLUDED."platform", "failureCount" = 0, "disabledAt" = NULL`;
}

export async function deleteSubscription(endpoint: string) {
  await ensurePushTable();
  await prisma.$executeRaw`DELETE FROM "WebPushSubscription" WHERE "endpoint" = ${endpoint}`;
}

export interface StoredSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Active subscriptions that have not been messaged in the last `minHours`. */
export async function listSendable(minHours = 20): Promise<StoredSubscription[]> {
  await ensurePushTable();
  return prisma.$queryRaw<StoredSubscription[]>`
    SELECT "id","endpoint","p256dh","auth" FROM "WebPushSubscription"
    WHERE "disabledAt" IS NULL
      AND ("lastSentAt" IS NULL OR "lastSentAt" < now() - make_interval(hours => ${minHours}::int))
    ORDER BY "createdAt"`;
}

export async function markSent(id: string) {
  await prisma.$executeRaw`UPDATE "WebPushSubscription" SET "lastSentAt" = now(), "failureCount" = 0 WHERE "id" = ${id}`;
}

export async function markGone(id: string) {
  await prisma.$executeRaw`DELETE FROM "WebPushSubscription" WHERE "id" = ${id}`;
}

/** Transient failure: keep the subscription but retire it after repeated errors. */
export async function markFailed(id: string, maxFailures = 5) {
  await prisma.$executeRaw`
    UPDATE "WebPushSubscription"
    SET "failureCount" = "failureCount" + 1,
        "disabledAt" = CASE WHEN "failureCount" + 1 >= ${maxFailures}::int THEN now() ELSE "disabledAt" END
    WHERE "id" = ${id}`;
}

export async function countActive(): Promise<number> {
  await ensurePushTable();
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM "WebPushSubscription" WHERE "disabledAt" IS NULL`;
  return rows[0]?.count ?? 0;
}
