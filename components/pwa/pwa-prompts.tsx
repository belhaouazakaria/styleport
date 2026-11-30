"use client";

import { Bell, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { trackGrowthEvent } from "@/lib/analytics-events";
import { ENGAGEMENT_EVENT, readTranslationCount } from "@/lib/engagement";
import { isInAppBrowser } from "@/lib/in-app-browser";
import { startInstallPromptCapture } from "@/lib/install-prompt";
import {
  getExistingSubscription,
  pushSupported,
  refreshSubscription,
  registerServiceWorker,
  subscribeToPush,
} from "@/lib/push/client";

const PUSH_DISMISS_KEY = "saytwist:push-dismissed";
const PUSH_SNOOZE_DAYS = 30;

function recentlyDismissed(key: string, days: number) {
  try {
    const stamp = Number.parseInt(window.localStorage.getItem(key) || "0", 10);
    return Number.isFinite(stamp) && Date.now() - stamp < days * 86_400_000;
  } catch {
    return false;
  }
}

function dismiss(key: string) {
  try {
    window.localStorage.setItem(key, String(Date.now()));
  } catch {
    // Storage may be blocked; the prompt then returns on the next visit.
  }
}

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

/**
 * Registers the service worker, captures Chrome's install event for the
 * install card, and offers daily notifications once a visitor has translated.
 * Installing the app is handled by the always-visible card under the result.
 */
export function PwaPrompts() {
  const pathname = usePathname() || "/";
  const hidden = pathname.startsWith("/admin") || pathname.startsWith("/login");
  const [showPush, setShowPush] = useState(false);
  const [status, setStatus] = useState<"idle" | "busy" | "error">("idle");

  useEffect(() => {
    if (hidden) return;
    startInstallPromptCapture();
    void registerServiceWorker().then(() => refreshSubscription());
  }, [hidden]);

  const evaluate = useCallback(async () => {
    if (hidden || isInAppBrowser()) return setShowPush(false);
    const ios = isIos();
    const canAskPush =
      readTranslationCount() >= 1 &&
      pushSupported() &&
      Notification.permission === "default" &&
      !recentlyDismissed(PUSH_DISMISS_KEY, PUSH_SNOOZE_DAYS) &&
      // iPhones can only receive push from the installed home-screen app.
      (!ios || isStandalone());
    setShowPush(canAskPush && !(await getExistingSubscription()));
  }, [hidden]);

  useEffect(() => {
    // Evaluated after render so storage and browser APIs are available.
    const timer = window.setTimeout(() => void evaluate(), 0);
    window.addEventListener(ENGAGEMENT_EVENT, evaluate);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(ENGAGEMENT_EVENT, evaluate);
    };
  }, [evaluate]);

  useEffect(() => {
    if (showPush) trackGrowthEvent("pwa_prompt_shown", { kind: "push" });
  }, [showPush]);

  if (hidden || !showPush) return null;

  async function enablePush() {
    setStatus("busy");
    const result = await subscribeToPush();
    trackGrowthEvent("push_prompt_result", { result });
    if (result === "error") {
      setStatus("error");
      return;
    }
    if (result === "denied") dismiss(PUSH_DISMISS_KEY);
    setStatus("idle");
    setShowPush(false);
  }

  function close() {
    dismiss(PUSH_DISMISS_KEY);
    trackGrowthEvent("pwa_prompt_closed", { kind: "push" });
    setShowPush(false);
  }

  return (
    <div
      role="dialog"
      aria-label="Get one fun twist a day"
      className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="border-brand-200 mx-auto w-full max-w-md rounded-2xl border bg-white p-3 shadow-[0_10px_40px_rgba(15,23,42,0.18)]">
        <div className="flex items-start gap-3">
          <span className="bg-brand-100 text-brand-800 mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
            <Bell className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-ink text-sm font-bold">Get one fun twist a day</p>
            <p className="text-muted-ink mt-0.5 text-xs leading-5">
              A daily notification with a translator to try. Turn off any time.
            </p>
            {status === "error" ? (
              <p className="mt-1 text-xs text-red-600">That did not work. Please try again later.</p>
            ) : null}
          </div>
          <button type="button" onClick={close} aria-label="Not now" className="text-muted-ink -mr-1 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={() => void enablePush()} disabled={status === "busy"} className="bg-brand-500 min-h-11 flex-1 rounded-full px-4 text-sm font-extrabold text-white disabled:opacity-60">
            Turn on notifications
          </button>
          <button type="button" onClick={close} className="text-muted-ink min-h-11 rounded-full px-4 text-sm font-bold">
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
