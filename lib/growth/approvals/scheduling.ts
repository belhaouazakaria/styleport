import { sourceDispatchSlots } from "@/lib/growth/viral/source-schedule";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { readDailyRotation } from "@/lib/growth/portfolio/daily-rotation-store";
import { recommendPublicationTiming } from "@/lib/growth/publishing/service";
import { controlledSlotsBetween } from "@/lib/growth/publishing/timing";

/**
 * Last resort for a day that still needs pins: any half-hour mark between
 * `from` and 30 minutes before `end` that keeps a minimum gap to every other
 * pin. Used only when the preferred windows are all taken, so a day with a
 * missing pin is filled instead of pushed to a later day.
 */
export function fallbackSlotToday(
  from: Date,
  end: Date,
  taken: { scheduledAt: Date | null }[],
  minGapMs = 60 * 60000,
  candidates?: Date[],
): Date | null {
  const free = (at: Date) =>
    !taken.some(
      (p) =>
        p.scheduledAt && Math.abs(p.scheduledAt.getTime() - at.getTime()) < minGapMs,
    );
  if (candidates) return candidates.find(free) ?? null;
  const half = 30 * 60000;
  const limit = end.getTime() - half;
  for (let t = Math.ceil(from.getTime() / half) * half; t <= limit; t += half) {
    if (free(new Date(t))) return new Date(t);
  }
  return null;
}

/** Recommendations consume no quota. Approval atomically rechecks all caps.
 * Account and destination are fixed before offering the review. */
export async function recommendReviewSchedule(
  accountId: string,
  subjectId: string,
  channel: "NATIVE" | "SOURCE",
  now = new Date(),
  db: Prisma.TransactionClient | typeof prisma = prisma,
  notBeforeDate = now,
) {
  const pending = await db.growthApprovalRequest.findMany({
    where: {
      kind: { in: ["NATIVE_PIN", "SOURCE_PIN"] },
      status: "PENDING",
      expiresAt: { gt: now },
      subjectId: { not: subjectId },
    },
    select: { kind: true, snapshot: true },
    take: 201,
  });
  if (pending.length > 200) throw Error("REVIEW_QUEUE_TOO_LARGE");
  const reservations = pending.flatMap((r) => {
    const snapshot = r.snapshot as { scheduledAt?: string } | null;
    const scheduledAt = new Date(snapshot?.scheduledAt || "");
    return Number.isFinite(scheduledAt.getTime())
      ? [{ scheduledAt, kind: r.kind }]
      : [];
  });
  const policy = await db.growthViralProgramSettings.findUnique({
    where: { id: "global" },
  });
  for (let offset = 0; offset < 30; offset++) {
    const day = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + offset,
      ),
    );
    const end = new Date(day.getTime() + 86400000);
    if (end <= notBeforeDate) continue;
    const rotation = await readDailyRotation(day, db);
    if (policy?.mode === "ACTIVE" && rotation.accountId !== accountId) continue;
    const [native, sources] = await Promise.all([
      db.growthPinPublication.findMany({
        where: {
          scheduledAt: { gte: day, lt: end },
          status: { notIn: ["CANCELLED", "FAILED_TERMINAL"] },
        },
        select: { scheduledAt: true },
        take: 101,
      }),
      db.growthViralPinTest.findMany({
        where: {
          scheduledAt: { gte: day, lt: end },
          status: {
            in: ["APPROVED", "PUBLISHING", "OUTCOME_UNKNOWN", "PUBLISHED"],
          },
        },
        select: { scheduledAt: true },
        take: 101,
      }),
    ]);
    const reserved = reservations.filter(
      (r) => r.scheduledAt >= day && r.scheduledAt < end,
    );
    native.push(
      ...reserved
        .filter((r) => r.kind === "NATIVE_PIN")
        .map((r) => ({ scheduledAt: r.scheduledAt })),
    );
    sources.push(
      ...reserved
        .filter((r) => r.kind === "SOURCE_PIN")
        .map((r) => ({ scheduledAt: r.scheduledAt })),
    );
    const cap = Math.min(
      5,
      policy?.maxPinsPerDay ?? 5,
      rotation.targetPins || 5,
    );
    const channelCount = channel === "SOURCE" ? sources.length : native.length;
    const channelCap =
      policy?.mode === "ACTIVE"
        ? channel === "SOURCE"
          ? rotation.source
          : rotation.original
        : cap;
    if (native.length + sources.length >= cap || channelCount >= channelCap)
      continue;
    const notBefore = new Date(
      Math.max(
        now.getTime() + 15 * 60000,
        notBeforeDate.getTime(),
        day.getTime(),
      ),
    );
    if (channel === "SOURCE") {
      // The isolated source publisher runs hourly at 15:17–23:17 UTC.
      // Native audience windows include 02:00 UTC, which this publisher
      // cannot execute. Reserve actual dispatch slots on this UTC day.
      for (const slot of sourceDispatchSlots(day, notBefore)) {
        if (
          ![...native, ...sources].some(
            (p) =>
              p.scheduledAt &&
              Math.abs(p.scheduledAt.getTime() - slot.getTime()) < 90 * 60000,
          )
        ) {
          return slot;
        }
      }
      const sourceFallback = fallbackSlotToday(
        notBefore,
        end,
        [...native, ...sources],
        60 * 60000,
        sourceDispatchSlots(day, notBefore),
      );
      if (sourceFallback && offset === 0) return sourceFallback;
      continue;
    }
    let timing = await recommendPublicationTiming(
      accountId,
      subjectId,
      notBefore,
      [...native, ...sources].flatMap((p) =>
        p.scheduledAt ? [{ scheduledAt: p.scheduledAt }] : [],
      ),
    );
    // The preferred hour may already be behind us today. That must not skip the
    // whole day: use any controlled window still free before the day ends.
    if (timing.scheduledAt >= end) {
      const free = controlledSlotsBetween(notBefore, end).find(
        (slot) =>
          ![...native, ...sources].some(
            (p) =>
              p.scheduledAt &&
              Math.abs(p.scheduledAt.getTime() - slot.getTime()) < 90 * 60000,
          ),
      );
      if (free) return free;
    }
    // Try another controlled window on the SAME day before skipping it.
    for (let attempt = 0; attempt < 8 && timing.scheduledAt < end; attempt++) {
      if (
        ![...native, ...sources].some(
          (p) =>
            p.scheduledAt &&
            Math.abs(p.scheduledAt.getTime() - timing.scheduledAt.getTime()) <
              90 * 60000,
        )
      ) {
        if (timing.scheduledAt >= day) return timing.scheduledAt;
      }
      timing = await recommendPublicationTiming(
        accountId,
        subjectId,
        new Date(timing.scheduledAt.getTime() + 90 * 60000),
      );
    }
    const fallback = fallbackSlotToday(notBefore, end, [...native, ...sources]);
    if (fallback && offset === 0) return fallback;
    continue;
  }
  throw Error("REVIEW_NO_SAFE_SLOT");
}
