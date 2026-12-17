import { Prisma } from "@prisma/client";
import { hasPinterestScopes, PINTEREST_CREATE_PIN_SCOPES } from "@/lib/growth/pinterest/config";
import { prisma } from "@/lib/prisma";

/** Winner fan-out: once a winner's translator is live, every connected account gets
 * its own Pin for that translator. This module only BOOKS each account's next
 * publishing slot (using the existing timing planner) and, when a generator is
 * supplied, asks the existing Creative Lab to draft the per-account Pin. Nothing
 * is approved or published here: the per-Pin owner approval stays in force.
 * Idempotency: one AppSetting row per (translator, account), so no account is
 * ever booked or drafted twice. No schema migration is needed. */
export const FANOUT_PREFIX = "growth.winnerFanout.";
export const fanoutKey = (translatorId: string, accountId: string) => FANOUT_PREFIX + translatorId + "." + accountId;

export type FanoutStatus = "BOOKED" | "CANDIDATE_READY" | "GENERATION_FAILED";
export type FanoutRow = {
  translatorId: string; translatorSlug: string; translatorName: string;
  accountId: string; accountName: string; status: FanoutStatus;
  scheduledAt: string; bookedAt: string; candidateId?: string | null; lastErrorCode?: string | null;
};
export type FanoutAccount = { id: string; username: string; activeRole: string | null; grantedScopes: string[]; boards: number };
export type FanoutDeps = {
  now?: Date;
  /** Next planned slot for an account (the existing planPublicationTiming, with the given booked slots reserved). */
  recommendTiming: (accountId: string, stableKey: string, now: Date, reservations: { scheduledAt: Date }[]) => Promise<{ scheduledAt: Date }>;
  /** Whether the existing daily rotation and quota would still approve a SayTwist Pin for this account at this slot.
   * Omitted = every slot is allowed (the approval step still enforces the rules). */
  slotAvailable?: (accountId: string, slot: Date, bookedThatDay: number) => Promise<boolean>;
  /** Drafts the per-account Pin through the existing Creative Lab; omitted = booking only. */
  generate?: (p: { accountId: string; translatorId: string }) => Promise<{ candidateId: string | null }>;
  notify?: (message: string) => Promise<boolean>;
};
export type FanoutItem = { accountId: string; account: string; outcome: "BOOKED" | "ALREADY_BOOKED" | "CANDIDATE_READY" | "SKIPPED_NOT_ELIGIBLE" | "SKIPPED_EXISTING_PIN" | "SKIPPED_SOURCE_ACCOUNT" | "GENERATION_FAILED"; scheduledAt?: string };

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Accounts that already have a Pin pointing at this translator (the winner's own account, or a hand-made Pin):
 * the winner is posted to the OTHER accounts only. */
async function accountsAlreadyPromoting(slug: string): Promise<Set<string>> {
  const rows = await prisma.growthPinterestPin.findMany({
    where: { destinationUrl: { contains: "/translators/" + slug } },
    select: { accountId: true, destinationUrl: true }, take: 200,
  });
  const exact = new RegExp("/translators/" + escapeRegExp(slug) + "(?:[/?#]|$)");
  return new Set(rows.filter(r => exact.test(r.destinationUrl ?? "")).map(r => r.accountId));
}

const asRow = (value: unknown): FanoutRow | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as FanoutRow : null;

export async function listFanoutRows(db: Pick<typeof prisma, "appSetting"> = prisma): Promise<FanoutRow[]> {
  const rows = await db.appSetting.findMany({ where: { key: { startsWith: FANOUT_PREFIX } }, take: 1000 });
  return rows.map(r => asRow(r.value)).filter((r): r is FanoutRow => Boolean(r));
}

async function eligibleAccounts(): Promise<FanoutAccount[]> {
  const accounts = await prisma.growthPinterestAccount.findMany({
    where: { connectionStatus: "CONNECTED" },
    select: { id: true, username: true, activeRole: true, grantedScopes: true, boards: { where: { isActive: true }, select: { id: true }, take: 1 } },
    orderBy: { username: "asc" }, take: 6,
  });
  return accounts
    .filter(a => hasPinterestScopes(a.grantedScopes, PINTEREST_CREATE_PIN_SCOPES))
    .map(a => ({ id: a.id, username: a.username, activeRole: a.activeRole, grantedScopes: a.grantedScopes, boards: a.boards.length }));
}

const MAX_SLOT_TRIES = 14;
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/** The next slot the normal planner offers that the daily rotation and quota would also accept. */
async function bookNextAvailableSlot(
  accountId: string, translatorId: string, now: Date,
  reserved: Map<string, { scheduledAt: Date }[]>, deps: FanoutDeps,
): Promise<{ scheduledAt: Date } | null> {
  const probes = [...(reserved.get(accountId) ?? [])];
  const all = [...reserved.values()].flat();
  for (let i = 0; i < MAX_SLOT_TRIES; i++) {
    const slot = await deps.recommendTiming(accountId, "winner-fanout:" + translatorId + ":" + accountId, now, probes);
    const sameDay = all.filter(r => dayOf(r.scheduledAt) === dayOf(slot.scheduledAt)).length;
    if (!deps.slotAvailable || await deps.slotAvailable(accountId, slot.scheduledAt, sameDay)) return slot;
    probes.push({ scheduledAt: slot.scheduledAt });
  }
  return null;
}

export async function runWinnerFanout(
  translator: { id: string; slug: string; name: string }, deps: FanoutDeps,
): Promise<FanoutItem[]> {
  const now = deps.now ?? new Date();
  const items: FanoutItem[] = [];
  const accounts = await eligibleAccounts();
  const rows = await listFanoutRows();
  const promoting = await accountsAlreadyPromoting(translator.slug);
  // Slots already booked for each account (any winner) stay reserved, so two winners never share one.
  const reserved = new Map<string, { scheduledAt: Date }[]>();
  for (const row of rows) {
    const at = new Date(row.scheduledAt);
    if (at > now) reserved.set(row.accountId, [...(reserved.get(row.accountId) ?? []), { scheduledAt: at }]);
  }
  for (const account of accounts) {
    const base = { accountId: account.id, account: account.username };
    if (!account.activeRole || account.boards === 0) { items.push({ ...base, outcome: "SKIPPED_NOT_ELIGIBLE" }); continue; }
    if (promoting.has(account.id)) { items.push({ ...base, outcome: "SKIPPED_SOURCE_ACCOUNT" }); continue; }
    const key = fanoutKey(translator.id, account.id);
    let row = asRow((await prisma.appSetting.findUnique({ where: { key } }))?.value);
    if (!row) {
      // A live or queued Pin for this translator on this account already exists: never duplicate it.
      const existing = await prisma.growthPinCandidate.findFirst({
        where: { translatorId: translator.id, accountId: account.id, status: { in: ["DRAFT", "RENDERING", "READY", "DEFERRED"] } },
        select: { id: true },
      });
      if (existing) { items.push({ ...base, outcome: "SKIPPED_EXISTING_PIN" }); continue; }
    }
    if (!row || (row.status === "BOOKED" && new Date(row.scheduledAt) <= now)) {
      // Book the place: the next slot the normal planner would give this account.
      const slot = await bookNextAvailableSlot(account.id, translator.id, now, reserved, deps);
      if (!slot) { items.push({ ...base, outcome: "SKIPPED_NOT_ELIGIBLE" }); continue; }
      row = {
        ...(row ?? {}), translatorId: translator.id, translatorSlug: translator.slug, translatorName: translator.name,
        accountId: account.id, accountName: account.username, status: "BOOKED",
        scheduledAt: slot.scheduledAt.toISOString(), bookedAt: now.toISOString(),
      } as FanoutRow;
      await prisma.appSetting.upsert({ where: { key }, create: { key, value: row as unknown as Prisma.InputJsonObject }, update: { value: row as unknown as Prisma.InputJsonObject } });
      reserved.set(account.id, [...(reserved.get(account.id) ?? []), { scheduledAt: slot.scheduledAt }]);
      items.push({ ...base, outcome: "BOOKED", scheduledAt: row.scheduledAt });
    } else {
      items.push({ ...base, outcome: row.status === "CANDIDATE_READY" ? "CANDIDATE_READY" : "ALREADY_BOOKED", scheduledAt: row.scheduledAt });
    }
    if (deps.generate && row.status !== "CANDIDATE_READY") {
      try {
        const made = await deps.generate({ accountId: account.id, translatorId: translator.id });
        if (made.candidateId) {
          row = { ...row, status: "CANDIDATE_READY", candidateId: made.candidateId, lastErrorCode: null };
          await prisma.appSetting.upsert({ where: { key }, create: { key, value: row as unknown as Prisma.InputJsonObject }, update: { value: row as unknown as Prisma.InputJsonObject } });
          items[items.length - 1] = { ...base, outcome: "CANDIDATE_READY", scheduledAt: row.scheduledAt };
        }
      } catch (error) {
        const code = (error instanceof Error ? error.message : "GENERATION_FAILED").replace(/[^A-Z0-9_]/g, "").slice(0, 64) || "GENERATION_FAILED";
        row = { ...row, status: "BOOKED", lastErrorCode: code };
        await prisma.appSetting.upsert({ where: { key }, create: { key, value: row as unknown as Prisma.InputJsonObject }, update: { value: row as unknown as Prisma.InputJsonObject } });
        items[items.length - 1] = { ...base, outcome: "GENERATION_FAILED", scheduledAt: row.scheduledAt };
      }
    }
  }
  const booked = items.filter(i => i.outcome === "BOOKED");
  if (booked.length && deps.notify) {
    const skipNote: Record<string, string> = {
      SKIPPED_SOURCE_ACCOUNT: "already has a Pin for this translator (the winner)",
      SKIPPED_EXISTING_PIN: "already has a Pin queued for this translator",
      SKIPPED_NOT_ELIGIBLE: "no free slot or board yet, retried every hour",
    };
    const skipped = items.filter(i => skipNote[i.outcome]);
    await deps.notify(
      `SayTwist winner Pins booked for "${translator.name}"\n` +
      booked.map(i => `- ${i.account}: next slot ${i.scheduledAt!.slice(0, 16).replace("T", " ")} UTC (needs your approval)`).join("\n") +
      (skipped.length ? "\nNot booked:\n" + skipped.map(i => `- ${i.account}: ${skipNote[i.outcome]}`).join("\n") : "") +
      `\nTranslator: ${translator.slug}`).catch(() => false);
  }
  return items;
}

/** The booked place for a translator's Pin on an account, when one is still in the future. */
export async function readBookedWinnerSlot(translatorId: string, accountId: string, now: Date): Promise<Date | null> {
  const row = asRow((await prisma.appSetting.findUnique({ where: { key: fanoutKey(translatorId, accountId) } }))?.value);
  if (!row) return null;
  const at = new Date(row.scheduledAt);
  return Number.isFinite(at.getTime()) && at > now ? at : null;
}

export type FanoutOverviewRow = FanoutRow & { state: "BOOKED" | "PIN_DRAFTED" | "APPROVED" | "PUBLISHED" | "PAST"; publishAt: string };

/** Per-account next publishing date for each winner Pin, for the admin Growth page. */
export async function getWinnerFanoutOverview(now = new Date()): Promise<FanoutOverviewRow[]> {
  const rows = (await listFanoutRows()).sort((a, b) => b.bookedAt.localeCompare(a.bookedAt)).slice(0, 30);
  const ids = rows.map(r => r.candidateId).filter((v): v is string => Boolean(v));
  const pubs = ids.length ? await prisma.growthPinPublication.findMany({
    where: { candidateId: { in: ids }, status: { notIn: ["CANCELLED", "FAILED_TERMINAL"] } },
    select: { candidateId: true, scheduledAt: true, status: true },
  }) : [];
  return rows.map(row => {
    const pub = pubs.find(p => p.candidateId === row.candidateId);
    if (pub) return { ...row, state: pub.status === "PUBLISHED" ? "PUBLISHED" as const : "APPROVED" as const, publishAt: pub.scheduledAt.toISOString() };
    const past = new Date(row.scheduledAt) <= now;
    return { ...row, state: past ? "PAST" as const : row.candidateId ? "PIN_DRAFTED" as const : "BOOKED" as const, publishAt: row.scheduledAt };
  });
}
