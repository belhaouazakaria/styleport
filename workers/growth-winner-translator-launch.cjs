/* eslint-disable @typescript-eslint/no-require-imports */
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { validatedDatabaseUrl } = require("./growth-lease-watchdog-launch.cjs");
const { loadPinterestRuntimeEnv } = require("./growth-daily-observe-launch.cjs");

// Standalone winner service: it needs neither the daily analysis chain nor the
// 13:00 observe run, so one blocked daily job can never delay a winner Pin.
const APP = "/home/saytwist/htdocs/saytwist.com";
const NODEDIR = "/home/saytwist/.nvm/versions/node/v24.20.0/bin";
const NODE = NODEDIR + "/node";
const PM2 = "/home/saytwist/.npm/_npx/5f7878ce38f1eb13/node_modules/pm2/bin/pm2";
const CREDENTIAL = /^sk-[A-Za-z0-9_-]{12,}$/;
const PROJECT = /^proj_[A-Za-z0-9_-]{3,128}$/;

function run() {
  const sha = fs.readFileSync(APP + "/.deployed-release", "utf8").trim();
  if (!/^[a-f0-9]{40}$/.test(sha) ||
      process.env.GROWTH_WINNER_TRANSLATOR_LAUNCH !== "true" ||
      process.cwd() !== APP || os.userInfo().username !== "saytwist" ||
      process.getuid?.() === 0 || process.execPath !== NODE) throw Error("RUNTIME_INVALID");
  const sys = args => spawnSync("/usr/bin/systemctl", args,
    { encoding: "utf8", timeout: 5000, maxBuffer: 4096 });
  if (sys(["is-active", "--quiet", "saytwist-growth-lease-watchdog.timer"]).status !== 0) {
    throw Error("WATCHDOG_NOT_ACTIVE");
  }
  const p = spawnSync(PM2, ["jlist"], {
    cwd: APP, encoding: "utf8", timeout: 10000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, PM2_HOME: "/home/saytwist/.pm2",
      PATH: NODEDIR + ":/usr/local/bin:/usr/bin:/bin" },
  });
  if (p.status !== 0 || p.error) throw Error("PM2_UNAVAILABLE");
  const rows = JSON.parse(p.stdout);
  const db = validatedDatabaseUrl(rows);
  const app = rows.find(x => x.name === "saytwist").pm2_env;
  const value = key => app[key] ?? app.env?.[key];
  for (const flag of ["GROWTH_WORKER_RUN_ENABLED", "GROWTH_DAILY_REPORT_SCHEDULE_ENABLED",
    "TELEGRAM_REPORTS_ENABLED", "GROWTH_ATTRIBUTION_COLLECTION_ENABLED"]) {
    if (value(flag) === "true") throw Error("CONFLICTING_AUTOMATION");
  }
  if (["OBSERVE", "RECOMMEND", "PREPARE", "APPROVED_PUBLISH"].includes(
    value("GROWTH_ROLLOUT_MODE"))) throw Error("GLOBAL_ROLLOUT_NOT_OFF");
  // Dedicated credentials from the root-only systemd EnvironmentFile; the
  // site-wide OpenAI credential is only compared, never forwarded.
  const key = process.env.GROWTH_OPENAI_API_KEY || "";
  const project = process.env.GROWTH_OPENAI_PROJECT_ID || "";
  const normalKey = value("OPENAI_API_KEY") || "";
  if (!CREDENTIAL.test(key) || !PROJECT.test(project) ||
      !normalKey || key === normalKey) throw Error("AI_PROJECT_NOT_ISOLATED");
  if (!fs.existsSync("workers/growth-winner-translator.ts") ||
      !fs.existsSync("node_modules/tsx/dist/cli.mjs")) throw Error("RELEASE_MISSING");
  const child = spawnSync(NODE,
    ["node_modules/tsx/dist/cli.mjs", "workers/growth-winner-translator.ts"], {
      cwd: APP, encoding: "utf8", timeout: 600_000, maxBuffer: 1024 * 1024,
      env: {
        ...loadPinterestRuntimeEnv(APP),
        NODE_ENV: "production", HOME: "/home/saytwist",
        PATH: NODEDIR + ":/usr/local/bin:/usr/bin:/bin",
        DATABASE_URL: db, EXPECTED_RELEASE: sha,
        APP_BASE_URL: "https://saytwist.com",
        OPENAI_MODEL: "gpt-4.1-mini",
        GROWTH_OPENAI_API_KEY: key, GROWTH_OPENAI_PROJECT_ID: project,
        // Off unless the root-owned unit explicitly turns on per-account winner Pin drafting.
        GROWTH_WINNER_FANOUT_IMAGES: process.env.GROWTH_WINNER_FANOUT_IMAGES === "true" ? "true" : "false",
        GROWTH_AI_IMAGE_ENABLED: process.env.GROWTH_WINNER_FANOUT_IMAGES === "true" ? "true" : "false",
        GROWTH_WINNER_TRANSLATOR_ENABLED: "true",
        GROWTH_WINNER_TRANSLATOR_ENTRYPOINT: "true",
        GROWTH_AUTONOMOUS_CONTENT_ENTRYPOINT: "false",
        GROWTH_V2_INTELLIGENCE_ENABLED: "false",
        GROWTH_WORKER_RUN_ENABLED: "false", GROWTH_ROLLOUT_MODE: "OFF",
        GROWTH_DAILY_REPORT_SCHEDULE_ENABLED: "false",
        TELEGRAM_REPORTS_ENABLED: "false",
        GROWTH_ATTRIBUTION_COLLECTION_ENABLED: "false",
      },
    });
  const lines = (child.stdout || "").trim().split("\n").filter(line => line.startsWith("GROWTH_WINNER_TRANSLATOR"));
  if (child.error || child.status !== 0 || lines[0] !== "GROWTH_WINNER_TRANSLATOR=PASSED") {
    const reported = (child.stderr || "").trim().split("\n").pop() || "";
    const match = /^GROWTH_WINNER_TRANSLATOR=BLOCKED:([A-Za-z0-9_]{1,60})$/.exec(reported);
    throw Error("WINNER_CYCLE_FAILED" + (match ? "_" + match[1] : "_EXIT" + String(child.status === null ? "NONE" : child.status)));
  }
  process.stdout.write(lines.join("\n") + "\n");
}
if (require.main === module) {
  try { run(); } catch (error) {
    const code = error instanceof Error && /^[A-Z][A-Za-z0-9_]{2,100}$/.test(error.message) ? error.message : "";
    process.stderr.write("GROWTH_WINNER_TRANSLATOR_LAUNCH=BLOCKED" + (code ? ":" + code : "") + "\n");
    process.exitCode = 1;
  }
}
module.exports = { run };
