import webpush from "web-push";

import { prisma } from "@/lib/prisma";

import { buildDailyPushMessage, pickDailyTranslator, type PushCandidate } from "./daily-message";
import { listSendable, markFailed, markGone, markSent, type StoredSubscription } from "./subscriptions";

export interface DailyPushResult {
  status: "SENT" | "DRY_RUN" | "NO_SUBSCRIBERS" | "NO_TRANSLATOR" | "NOT_CONFIGURED";
  translatorSlug?: string;
  sent: number;
  removed: number;
  failed: number;
  recipients: number;
}

const CONCURRENCY = 10;

async function loadCandidates(): Promise<(PushCandidate & { id: string })[]> {
  const rows = await prisma.translator.findMany({
    where: { isActive: true, archivedAt: null, editorialExamples: { some: {} } },
    select: {
      id: true,
      slug: true,
      name: true,
      shortDescription: true,
      editorialExamples: {
        orderBy: { sortOrder: "asc" },
        take: 1,
        select: { originalText: true, transformedText: true },
      },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    shortDescription: row.shortDescription,
    example: row.editorialExamples[0] ?? null,
  }));
}

export async function sendDailyPush(options: { now?: Date; dryRun?: boolean } = {}): Promise<DailyPushResult> {
  const now = options.now ?? new Date();
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) {
    return { status: "NOT_CONFIGURED", sent: 0, removed: 0, failed: 0, recipients: 0 };
  }

  const recipients = await listSendable();
  if (!recipients.length) return { status: "NO_SUBSCRIBERS", sent: 0, removed: 0, failed: 0, recipients: 0 };

  const picked = pickDailyTranslator(await loadCandidates(), now);
  if (!picked) return { status: "NO_TRANSLATOR", sent: 0, removed: 0, failed: 0, recipients: recipients.length };

  const message = buildDailyPushMessage(picked);
  if (options.dryRun) {
    return { status: "DRY_RUN", translatorSlug: picked.slug, sent: 0, removed: 0, failed: 0, recipients: recipients.length };
  }

  webpush.setVapidDetails("https://saytwist.com", publicKey, privateKey);
  const payload = JSON.stringify(message);
  const counts = { sent: 0, removed: 0, failed: 0 };

  async function deliver(subscription: StoredSubscription) {
    try {
      await webpush.sendNotification(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        payload,
        { TTL: 12 * 60 * 60, urgency: "low", timeout: 10_000 },
      );
      await markSent(subscription.id);
      counts.sent += 1;
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await markGone(subscription.id);
        counts.removed += 1;
      } else {
        await markFailed(subscription.id);
        counts.failed += 1;
      }
    }
  }

  for (let index = 0; index < recipients.length; index += CONCURRENCY) {
    await Promise.all(recipients.slice(index, index + CONCURRENCY).map(deliver));
  }

  return { status: "SENT", translatorSlug: picked.slug, recipients: recipients.length, ...counts };
}
