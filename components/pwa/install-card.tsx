"use client";

import { ChevronLeft, EllipsisVertical, MoreHorizontal, Share, SquarePlus } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { trackGrowthEvent } from "@/lib/analytics-events";
import { copyText } from "@/lib/copy-text";
import { isInAppBrowser } from "@/lib/in-app-browser";
import {
  canPromptInstall,
  promptInstall,
  startInstallPromptCapture,
  subscribeInstallPrompt,
  wasInstalledHere,
} from "@/lib/install-prompt";
import { buildOpenInBrowserUrl } from "@/lib/open-in-browser";

type Mode = "none" | "in-app" | "ios" | "android-button" | "android-manual";

function readMode(): Mode {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const standalone =
    window.matchMedia?.("(display-mode: standalone)")?.matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if ((!ios && !android) || standalone || wasInstalledHere()) return "none";
  if (isInAppBrowser(ua)) return "in-app";
  if (ios) return "ios";
  return canPromptInstall() ? "android-button" : "android-manual";
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="bg-ink flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-extrabold text-white">
        {n}
      </span>
      <div className="min-w-0 pt-0.5 text-[0.95rem] leading-snug">{children}</div>
    </li>
  );
}

/** A tiny Safari toolbar with the button to press ringed, so the step is findable. */
function SafariToolbarHint() {
  return (
    <div
      aria-hidden="true"
      className="mt-2.5 flex items-center gap-2 rounded-full border border-slate-200 bg-slate-100 px-3 py-1.5"
    >
      <ChevronLeft className="h-4 w-4 shrink-0 text-slate-400" />
      <span className="flex-1 truncate rounded-full bg-white px-3 py-1 text-center text-xs font-semibold text-slate-500">
        saytwist.com
      </span>
      <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-slate-700">
        <span className="bg-accent-500/40 absolute inset-0 rounded-full motion-safe:animate-ping" />
        <span className="ring-accent-500 absolute inset-0 rounded-full ring-2" />
        <MoreHorizontal className="relative h-4 w-4" />
      </span>
    </div>
  );
}

/**
 * Always-visible "add to home screen" card under a finished translation, for
 * phones only. Android gets Chrome's one-tap install; iPhone gets a visual
 * guide (Apple gives websites no way to do it automatically); in-app browsers
 * such as Pinterest's get a button that opens the real browser first.
 */
export function InstallCard() {
  const mode = useSyncExternalStore(
    (listener) => {
      startInstallPromptCapture();
      return subscribeInstallPrompt(listener);
    },
    readMode,
    () => "none" as Mode,
  );
  const [busy, setBusy] = useState(false);
  const [handoffFailed, setHandoffFailed] = useState(false);
  const [copied, setCopied] = useState<"idle" | "yes" | "no">("idle");

  useEffect(() => {
    if (mode !== "none") trackGrowthEvent("pwa_install_card_shown", { mode });
  }, [mode]);

  if (mode === "none") return null;

  const ios = mode === "ios" || (mode === "in-app" && /iPhone|iPad|iPod/.test(navigator.userAgent));
  const browserName = ios ? "Safari" : "Chrome";

  async function install() {
    setBusy(true);
    trackGrowthEvent("pwa_install_card_tap", { mode });
    await promptInstall();
    setBusy(false);
  }

  function openInBrowser() {
    const target = buildOpenInBrowserUrl(window.location.href, navigator.userAgent);
    trackGrowthEvent("pwa_install_card_tap", { mode, available: target ? "yes" : "no" });
    if (!target) {
      setHandoffFailed(true);
      return;
    }
    window.location.href = target;
    // If this page stays in front, the hand-off was blocked: show the manual route.
    window.setTimeout(() => {
      if (document.visibilityState === "visible") setHandoffFailed(true);
    }, 1800);
  }

  async function copyLink() {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    setCopied((await copyText(url.toString())) ? "yes" : "no");
  }

  const buttonClass =
    "bg-accent-500 hover:bg-accent-600 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-5 text-base font-extrabold text-white shadow-[0_4px_0_#d9563b] active:translate-y-0.5 active:shadow-none disabled:opacity-60";

  return (
    <section
      aria-label="Add SayTwist to your home screen"
      className="border-brand-200 mt-5 rounded-[1.5rem] border-2 bg-white p-4 shadow-[0_6px_0_rgba(20,184,166,0.18)] sm:p-5"
    >
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- fixed 192px app icon, shown exactly as it will look on the home screen */}
        <img src="/icon-192.png" alt="" width={56} height={56} className="h-14 w-14 shrink-0 rounded-[1.1rem] shadow-md" />
        <div className="min-w-0">
          <h2 className="font-display text-ink text-xl leading-tight font-bold">Keep SayTwist on your home screen</h2>
          <p className="text-muted-ink mt-0.5 text-sm">One tap to open, like an app. Free, nothing to download.</p>
        </div>
      </div>

      <div className="mt-4">
        {mode === "android-button" ? (
          <button type="button" onClick={() => void install()} disabled={busy} className={buttonClass}>
            <SquarePlus className="h-5 w-5" aria-hidden="true" />
            Add to home screen
          </button>
        ) : null}

        {mode === "android-manual" ? (
          <ol className="space-y-3">
            <Step n={1}>
              Tap the <EllipsisVertical className="mx-0.5 inline h-4 w-4 align-text-bottom" aria-hidden="true" />{" "}
              <strong>menu</strong> at the top right of Chrome.
            </Step>
            <Step n={2}>
              Tap <strong>Add to Home screen</strong>, then <strong>Install</strong>.
            </Step>
          </ol>
        ) : null}

        {mode === "in-app" ? (
          <div className="space-y-3">
            <p className="text-ink text-[0.95rem] leading-snug">
              You&apos;re in Pinterest&apos;s browser, which can&apos;t add apps. Open SayTwist in{" "}
              <strong>{browserName}</strong> first, then add it in two taps.
            </p>
            <button type="button" onClick={openInBrowser} className={buttonClass}>
              Open in {browserName}
            </button>
            {handoffFailed ? (
              <div className="bg-brand-50 space-y-2 rounded-2xl p-3 text-sm">
                <p className="text-ink">
                  {ios
                    ? "Your phone blocked that. Tap the share or compass icon at the bottom of this screen and choose Open in Safari."
                    : "Your phone blocked that. Tap the menu (three dots) and choose Open in Chrome."}
                </p>
                <button
                  type="button"
                  onClick={() => void copyLink()}
                  className="text-brand-800 min-h-10 rounded-full border border-brand-300 bg-white px-4 font-bold"
                >
                  {copied === "yes" ? "Link copied. Paste it in your browser" : copied === "no" ? "Copy failed" : "Copy link instead"}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {mode === "ios" ? (
          <ol className="space-y-4">
            <Step n={1}>
              <p>
                Tap the <strong>••• button</strong> at the bottom right of Safari.
              </p>
              <SafariToolbarHint />
              <p className="text-muted-ink mt-2 text-sm">
                Older iPhones show a Share icon <Share className="inline h-4 w-4 align-text-bottom" aria-hidden="true" /> in
                the middle instead. Tap that.
              </p>
            </Step>
            <Step n={2}>
              <p>
                Tap <strong>Share</strong>, then scroll down and tap{" "}
                <strong>
                  Add to Home Screen <SquarePlus className="inline h-4 w-4 align-text-bottom" aria-hidden="true" />
                </strong>
                .
              </p>
              <p className="text-muted-ink mt-1 text-sm">Don&apos;t see it? Tap View More at the bottom of the list.</p>
            </Step>
            <Step n={3}>
              <p>
                Tap <strong>Add</strong>. SayTwist is now on your home screen.
              </p>
            </Step>
          </ol>
        ) : null}
      </div>
    </section>
  );
}
