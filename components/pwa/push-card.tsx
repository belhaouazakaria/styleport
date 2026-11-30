"use client";

import { Bell, BellOff, BellRing } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { trackGrowthEvent } from "@/lib/analytics-events";
import { isInAppBrowser } from "@/lib/in-app-browser";
import { getExistingSubscription, pushSupported, subscribeToPush, unsubscribeFromPush } from "@/lib/push/client";

type State = "checking" | "hidden" | "ready" | "on" | "blocked" | "ios-install" | "error";

function isIos() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

async function readState(): Promise<State> {
  // Pop-up-blocking in-app browsers (Pinterest, Facebook) cannot do push at all.
  if (isInAppBrowser()) return "hidden";
  // Apple only lets the installed home-screen app receive web push.
  if (isIos() && !isStandalone()) return "ios-install";
  if (!pushSupported()) return "hidden";
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission === "granted" && (await getExistingSubscription())) return "on";
  return "ready";
}

/**
 * Always-visible "daily twist" opt-in under a finished translation. No pop-up:
 * one tap asks the browser for permission. iPhone Safari cannot receive push
 * until SayTwist is on the home screen, so it is told exactly that.
 */
export function PushCard() {
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void readState().then((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (state !== "checking" && state !== "hidden") trackGrowthEvent("push_card_shown", { state });
  }, [state]);

  const turnOn = useCallback(async () => {
    setBusy(true);
    const result = await subscribeToPush();
    trackGrowthEvent("push_prompt_result", { result, source: "card" });
    setState(result === "granted" ? "on" : result === "denied" ? "blocked" : "error");
    setBusy(false);
  }, []);

  const turnOff = useCallback(async () => {
    setBusy(true);
    if (await unsubscribeFromPush()) setState("ready");
    setBusy(false);
  }, []);

  if (state === "checking" || state === "hidden") return null;

  const Icon = state === "on" ? BellRing : state === "blocked" ? BellOff : Bell;

  return (
    <section
      aria-label="Daily twist notifications"
      className="border-brand-200 mt-4 rounded-[1.5rem] border-2 bg-white p-4 shadow-[0_6px_0_rgba(20,184,166,0.18)] sm:p-5"
    >
      <div className="flex items-start gap-3">
        <span className="bg-brand-100 text-brand-800 flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl">
          <Icon className="h-6 w-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-ink text-lg leading-tight font-bold">
            {state === "on" ? "Daily twist is on" : "Get one fun twist a day"}
          </h2>
          <p className="text-muted-ink mt-0.5 text-sm leading-snug">
            {state === "on"
              ? "You will get one new translator to try each evening."
              : state === "blocked"
                ? "Notifications are blocked for SayTwist. Allow them in your browser settings, then come back."
                : state === "ios-install"
                  ? "On iPhone, daily notifications work from the home-screen app. Add SayTwist to your home screen with the steps above, open it from there, then tap Turn on."
                  : state === "error"
                    ? "That did not work. Please try again in a moment."
                    : "A notification each evening with a translator to try. Free, turn it off any time."}
          </p>
        </div>
      </div>
      {state === "ready" || state === "error" ? (
        <button
          type="button"
          onClick={() => void turnOn()}
          disabled={busy}
          className="bg-brand-500 hover:bg-brand-600 mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-5 text-base font-extrabold text-white disabled:opacity-60"
        >
          <Bell className="h-5 w-5" aria-hidden="true" />
          Turn on daily twist
        </button>
      ) : null}
      {state === "on" ? (
        <button
          type="button"
          onClick={() => void turnOff()}
          disabled={busy}
          className="text-muted-ink mt-2 text-sm font-semibold underline underline-offset-2 disabled:opacity-60"
        >
          Turn off
        </button>
      ) : null}
    </section>
  );
}
