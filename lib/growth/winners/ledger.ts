import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** Winner-swap ledger stored in AppSetting (key = growth.winnerSwap.<pinId>).
 * The unique AppSetting key is the idempotency guard: one row per Pin, so a Pin
 * is converted and link-swapped at most once. No schema migration is needed
 * (production deploys are gated on a fixed migration set). */
export const LEDGER_PREFIX = "growth.winnerSwap.";
export type LedgerRow = { id: string; pinterestPinId: string; status: string; translatorSlug?: string | null } & Record<string, unknown>;
type Db = Pick<typeof prisma, "appSetting">;

const keyOf = (pinterestPinId: string) => LEDGER_PREFIX + pinterestPinId;
const json = (data: Record<string, unknown>) => JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
const asRow = (key: string, value: unknown): LedgerRow | null =>
  value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, unknown>), id: key } as LedgerRow : null;

export async function ledgerFind(pinterestPinId: string, db: Db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: keyOf(pinterestPinId) } });
  return row ? asRow(row.key, row.value) : null;
}

export async function ledgerUpsert(pinterestPinId: string, create: Record<string, unknown>, update: Record<string, unknown>, db: Db = prisma) {
  const key = keyOf(pinterestPinId);
  const existing = await ledgerFind(pinterestPinId, db);
  const value = json(existing
    ? { ...existing, ...update }
    : { status: "DETECTED", ...create, pinterestPinId, createdAt: new Date().toISOString() });
  delete value.id;
  await db.appSetting.upsert({ where: { key }, create: { key, value: value as Prisma.InputJsonObject }, update: { value: value as Prisma.InputJsonObject } });
  return asRow(key, value)!;
}

export async function ledgerUpdate(id: string, data: Record<string, unknown>, db: Db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: id } });
  if (!row) return null;
  const value = json({ ...(row.value as Record<string, unknown>), ...data });
  delete value.id;
  await db.appSetting.update({ where: { key: id }, data: { value: value as Prisma.InputJsonObject } });
  return asRow(id, value);
}

/** Compare-and-set claim: succeeds only when the stored status is unchanged and
 * not in `blocked`, so two runners can never swap the same Pin concurrently. */
export async function ledgerClaim(id: string, data: Record<string, unknown>, blocked: string[], db: Db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: id } });
  const current = row ? asRow(id, row.value) : null;
  if (!row || !current || blocked.includes(String(current.status))) return false;
  const value = json({ ...current, ...data });
  delete value.id;
  const res = await db.appSetting.updateMany({
    where: { key: id, value: { path: ["status"], equals: current.status } },
    data: { value: value as Prisma.InputJsonObject },
  });
  return res.count === 1;
}
