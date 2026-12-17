import { readFileSync } from "node:fs";
import os from "node:os";
import { GrowthJobType } from "@prisma/client";
import { fanoutDeps, retryOpenFanouts } from "@/workers/growth-winner-fanout";
import { runWinnerFanout, type FanoutDeps } from "@/lib/growth/winners/fanout";
import { isWinnerDecisionEvidence } from "@/lib/growth/economics/content-quotas";
import { activateWinnerTranslator, winnerActivationBlockReason } from "@/lib/growth/winners/activate";
import { queueWinnerSwapDiscordNotice } from "@/lib/growth/winners/notify";
import { checkOverduePins } from "@/lib/growth/winners/overdue";
import { runWinnerSwap, type WinnerDeps } from "@/lib/growth/winners/swap";
import { getPinterestPinLink, updatePinterestPinLink } from "@/lib/growth/pinterest/api";
import { runScopedContentJob } from "@/workers/growth-autonomous-content";
import { prisma } from "@/lib/prisma";

/**
 * Standalone, every-10-minutes winner path. A Pin that reached the impression
 * threshold on an anythingtranslate link gets its translator created and its
 * link swapped in the SAME run, without waiting for the daily analysis chain.
 * The AI budget, quality gates, activation checks and the scoped worker lease
 * are exactly the ones the daily content run uses.
 */
const TRANSIENT = new Set(["CONTENT_WORKER_NOT_IDLE", "CONTENT_LEASE_RACE", "CONTENT_JOB_ALREADY_ATTEMPTED"]);
const MAX_CREATIONS_PER_RUN = 3;

export async function pendingWinnerDecisions(limit = 20) {
  const conversions = await prisma.growthViralConversion.findMany({
    where: { status: "PROPOSED", decisionId: { not: null } }, orderBy: { createdAt: "asc" }, take: limit,
  });
  const out: Array<{ conversionId: string; decisionId: string }> = [];
  for (const conversion of conversions) {
    const decision = await prisma.growthDecision.findUnique({ where: { id: conversion.decisionId! } });
    if (decision?.status === "PROPOSED" && isWinnerDecisionEvidence(decision.evidence)) {
      out.push({ conversionId: conversion.id, decisionId: decision.id });
    }
  }
  return out;
}

export async function runWinnerTranslatorCycle(deps: WinnerDeps, fanout?: FanoutDeps) {
  if (fanout) deps = { ...deps, onTranslatorLive: async t => { await runWinnerFanout(t, fanout); } };
  const first = await runWinnerSwap(deps);
  let created = 0;
  const skipped: string[] = [];
  for (const item of (await pendingWinnerDecisions()).slice(0, MAX_CREATIONS_PER_RUN)) {
    try {
      await runScopedContentJob({
        type: GrowthJobType.TRANSLATOR_AUTOPILOT_EXECUTE, key: "viral-native-execute:" + item.conversionId,
        payload: { decisionId: item.decisionId },
      });
      created++;
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (!TRANSIENT.has(code)) throw error;
      skipped.push(code);
    }
  }
  // Activate and swap right away when something was created in this run.
  const last = created > 0 ? await runWinnerSwap(deps) : first;
  if (fanout) await retryOpenFanouts(fanout).catch(() => undefined);
  // Never fail silently: Discord alert when an approved Pin is overdue.
  await checkOverduePins(deps.notify).catch(() => undefined);
  return { failures: last.items.filter(i => i.outcome === "FAILED").map(i => i.detail ?? "ERROR"), considered: last.considered, created, skipped, swapped: last.items.filter(i => i.outcome === "SWAPPED").length,
    waiting: last.items.filter(i => i.outcome === "PREPARED_WAITING_FOR_TRANSLATOR" || i.outcome === "WAITING_FOR_ACTIVATION").length };
}

async function main() {
  try {
    if (process.env.NODE_ENV !== "production" || process.env.GROWTH_WINNER_TRANSLATOR_ENABLED !== "true" ||
        os.userInfo().username !== "saytwist" || (process.getuid?.() ?? -1) === 0 ||
        process.env.EXPECTED_RELEASE !== readFileSync(".deployed-release", "utf8").trim()) throw Error("RUNTIME_INVALID");
    for (const flag of ["GROWTH_WORKER_RUN_ENABLED", "GROWTH_DAILY_REPORT_SCHEDULE_ENABLED",
      "TELEGRAM_REPORTS_ENABLED", "GROWTH_ATTRIBUTION_COLLECTION_ENABLED"]) {
      if (process.env[flag] === "true") throw Error("CONFLICTING_AUTOMATION");
    }
    if (process.env.GROWTH_ROLLOUT_MODE !== "OFF") throw Error("ROLLOUT_NOT_OFF");
    const notify = async (message: string) => { try { await queueWinnerSwapDiscordNotice(message); return true; } catch { return false; } };
    const result = await runWinnerTranslatorCycle({
      activateTranslator: activateWinnerTranslator, activationBlockReason: winnerActivationBlockReason, updatePinLink: updatePinterestPinLink, readPinLink: getPinterestPinLink, notify,
    }, fanoutDeps(notify));
    console.log("GROWTH_WINNER_TRANSLATOR=PASSED");
    console.log("GROWTH_WINNER_TRANSLATOR_CONSIDERED=" + result.considered);
    console.log("GROWTH_WINNER_TRANSLATOR_CREATED=" + result.created);
    console.log("GROWTH_WINNER_TRANSLATOR_SWAPPED=" + result.swapped);
    console.log("GROWTH_WINNER_TRANSLATOR_WAITING=" + result.waiting);
    for (const detail of result.failures) console.log("GROWTH_WINNER_TRANSLATOR_FAILED=" + detail.replace(/[^A-Za-z0-9 .,:;_\-/()]/g, " ").slice(0, 200));
    if (result.skipped.length) console.log("GROWTH_WINNER_TRANSLATOR_SKIPPED=" + result.skipped.join(","));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    console.error("GROWTH_WINNER_TRANSLATOR=BLOCKED:" + (/^[A-Z][A-Z0-9_]{2,60}$/.test(message) ? message
      : error instanceof Error ? error.name.replace(/[^A-Za-z0-9_]/g, "").slice(0, 60) : "UNKNOWN"));
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect().catch(() => { process.exitCode = 1; });
  }
}
if (process.env.GROWTH_WINNER_TRANSLATOR_ENTRYPOINT === "true") void main();
