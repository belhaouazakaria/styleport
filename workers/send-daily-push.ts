import { loadGrowthWorkerEnvironment } from "./growth-worker-bootstrap";

/**
 * Sends the once-a-day "today's twist" web push. Run from the saytwist crontab.
 * Prints counts only, never endpoints or keys. `--dry-run` sends nothing.
 */
async function main() {
  loadGrowthWorkerEnvironment();
  const [{ sendDailyPush }, { prisma }] = await Promise.all([
    import("@/lib/push/send-daily"),
    import("@/lib/prisma"),
  ]);
  try {
    const result = await sendDailyPush({ dryRun: process.argv.includes("--dry-run") });
    console.log("[daily-push]", JSON.stringify(result));
  } catch {
    console.error("[daily-push] failed");
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main();
