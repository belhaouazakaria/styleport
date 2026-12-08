import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";

/** Winner-swap notices go through the existing Discord outbox (the courier
 * worker delivers GrowthNotification rows). The dedupe key is derived from the
 * message, so a retried run never posts the same notice twice. */
export async function queueWinnerSwapDiscordNotice(message: string, db: Pick<typeof prisma, "growthNotification"> = prisma) {
  const content = message.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").trim().slice(0, 1900);
  if (!content) return null;
  const dedupeKey = "winner-swap:" + createHash("sha256").update(content).digest("hex").slice(0, 40);
  await db.growthNotification.upsert({
    where: { dedupeKey },
    update: {},
    create: { dedupeKey, payload: { content: "SayTwist · Winner swap\n" + content, allowed_mentions: { parse: [] } } },
  });
  return dedupeKey;
}
