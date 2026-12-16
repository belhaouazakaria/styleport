import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const launcher = readFileSync("workers/growth-winner-translator-launch.cjs", "utf8");
const installer = readFileSync("workers/install-growth-winner-translator-systemd.sh", "utf8");
const worker = readFileSync("workers/growth-winner-translator.ts", "utf8");

describe("standalone winner translator service", () => {
  it("has valid scripts and runs every hour under the app user", () => {
    execFileSync("bash", ["-n", "workers/install-growth-winner-translator-systemd.sh"]);
    execFileSync("node", ["--check", "workers/growth-winner-translator-launch.cjs"]);
    expect(installer).toContain("OnUnitInactiveSec=1h");
    expect(installer).toContain("User=saytwist");
    expect(installer).toContain("EnvironmentFile=$AI_ENV");
  });
  it("does not depend on the daily analysis, observe or release-pin chain", () => {
    expect(launcher).not.toContain("saytwist-growth-autonomous-cycle");
    expect(launcher).not.toContain("saytwist-growth-daily-observe");
    expect(installer).not.toContain("EXPECTED_RELEASE");
  });
  it("keeps the safety gates: isolated AI project, rollout OFF, no conflicting automation, no Pin publishing", () => {
    expect(launcher).toContain("AI_PROJECT_NOT_ISOLATED");
    expect(launcher).toContain("key === normalKey");
    expect(launcher).toContain("GLOBAL_ROLLOUT_NOT_OFF");
    expect(launcher).toContain("CONFLICTING_AUTOMATION");
    // Images stay off unless the root-owned unit explicitly enables per-account winner Pin drafting.
    expect(launcher).toContain('GROWTH_AI_IMAGE_ENABLED: process.env.GROWTH_WINNER_FANOUT_IMAGES === "true" ? "true" : "false"');
    expect(launcher).not.toContain("OPENAI_API_KEY: normalKey");
    expect(worker).toContain("ROLLOUT_NOT_OFF");
    expect(worker).toContain("runScopedContentJob");
    expect(worker).not.toContain("publish");
  });
  it("creates, then activates and swaps in the same run", () => {
    expect(worker.indexOf("runWinnerSwap(deps)")).toBeLessThan(worker.indexOf("runScopedContentJob({"));
    expect(worker).toContain("created > 0 ? await runWinnerSwap(deps)");
  });
});
