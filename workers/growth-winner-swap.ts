import { getPinterestPinLink, updatePinterestPinLink } from "@/lib/growth/pinterest/api";
import { getTelegramReportSettings, submitTelegramDailyReport } from "@/lib/growth/reporting/telegram";
import { activateWinnerTranslator } from "@/lib/growth/winners/activate";
import { runWinnerSwap } from "@/lib/growth/winners/swap";
import { prisma } from "@/lib/prisma";

/** Daily winner check across ALL accounts: detect anythingtranslate Pins that
 * reached the impression threshold, make sure a translator exists (once) and
 * point the Pin at it. Use `--dry-run` to report without any write. No AI is
 * called here: translator creation is handed to the existing budgeted executor. */
async function notify(message: string) {
  try {
    const settings = getTelegramReportSettings();
    if (!settings.enabled) return false;
    await submitTelegramDailyReport(message, settings);
    return true;
  } catch { return false; }
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  try {
    const result = await runWinnerSwap({
      activateTranslator: activateWinnerTranslator,
      updatePinLink: updatePinterestPinLink,
      readPinLink: getPinterestPinLink,
      notify,
    }, { dryRun });
    console.log("GROWTH_WINNER_SWAP=" + (dryRun ? "DRY_RUN" : "COMPLETE"));
    console.log("GROWTH_WINNER_THRESHOLD=" + result.threshold);
    console.log("GROWTH_WINNER_CONSIDERED=" + result.considered);
    for (const item of result.items) console.log("GROWTH_WINNER_ITEM=" + JSON.stringify(item));
    if (result.items.some(i => i.outcome === "FAILED")) process.exitCode = 1;
  } catch (error) {
    console.error("GROWTH_WINNER_SWAP=BLOCKED", error instanceof Error ? error.message : "ERROR");
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}
if (process.env.GROWTH_WINNER_SWAP_ENTRYPOINT !== "false") void main();
