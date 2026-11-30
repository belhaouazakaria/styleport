"use client";

import { Bell, Download, Share, SquarePlus, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { trackGrowthEvent } from "@/lib/analytics-events";
import { ENGAGEMENT_EVENT, SHOW_INSTALL_EVENT, readTranslationCount } from "@/lib/engagement";
import { copyText } from "@/lib/copy-text";
import { isInAppBrowser } from "@/lib/in-app-browser";
import { ADD_TO_HOME_PARAM, ADD_TO_HOME_VALUE, buildOpenInBrowserUrl } from "@/lib/open-in-browser";
import {
  getExistingSubscription,
  pushSupported,
  refreshSubscription,
  registerServiceWorker,
  subscribeToPush,
} from "@/lib/push/client";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

type View = "install-android" | "install-ios" | "install-manual" | "open-browser" | "push" | null;

const INSTALL_DISMISS_KEY = "saytwist:pwa-install-dismissed";
const PUSH_DISMISS_KEY = "saytwist:push-dismissed";
const OPEN_BROWSER_DISMISS_KEY = "saytwist:open-browser-dismissed";
const INSTALL_SNOOZE_DAYS = 14;
// In-app browsers are the main route to an install, so ask again sooner.
const OPEN_BROWSER_SNOOZE_DAYS = 1;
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
 * Small, dismissible bottom bar that offers one thing at a time, and only after
 * the visitor has completed translations: install the app, then notifications.
 * It never appears in admin or once installed/subscribed. In-app browsers
 * (Pinterest) cannot install, so they get a hint to open the page in the
 * real browser instead.
 */
export function PwaPrompts() {
  const pathname = usePathname() || "/";
  const hidden = pathname.startsWith("/admin") || pathname.startsWith("/login");
  const [view, setView] = useState<View>(null);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosSteps, setShowIosSteps] = useState(false);
  const [status, setStatus] = useState<"idle" | "busy" | "error">("idle");
  const [forced, setForced] = useState(false);
  const [handoffFailed, setHandoffFailed] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (hidden) return;
    void registerServiceWorker().then(() => refreshSubscription());
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallEvent(null);
      setView(null);
      trackGrowthEvent("pwa_installed");
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [hidden]);

  const evaluate = useCallback(async () => {
    if (hidden) return setView(null);
    const count = readTranslationCount();
    const standalone = isStandalone();
    const ios = isIos();

    if (isInAppBrowser()) {
      const show = forced || (count >= 2 && !recentlyDismissed(OPEN_BROWSER_DISMISS_KEY, OPEN_BROWSER_SNOOZE_DAYS));
      return setView(show ? "open-browser" : null);
    }

    // Arriving from the in-app browser's "Open in Safari/Chrome" button: show the
    // install step straight away, even on a fresh browser with no translations.
    const arrived = new URLSearchParams(window.location.search).get(ADD_TO_HOME_PARAM) === ADD_TO_HOME_VALUE;
    if (
      !standalone &&
      (forced ||
        (count >= 2 && !recentlyDismissed(INSTALL_DISMISS_KEY, INSTALL_SNOOZE_DAYS)) ||
        (arrived && !recentlyDismissed(INSTALL_DISMISS_KEY, 1)))
    ) {
      if ((arrived || forced) && ios) setShowIosSteps(true);
      if (installEvent) return setView("install-android");
      if (ios) return setView("install-ios");
      // Asked for on demand, but the browser offers no install button.
      if (forced) return setView("install-manual");
    }

    const canAskPush =
      count >= 1 &&
      pushSupported() &&
      Notification.permission === "default" &&
      !recentlyDismissed(PUSH_DISMISS_KEY, PUSH_SNOOZE_DAYS) &&
      // iPhones can only receive push from the installed home-screen app.
      (!ios || standalone);
    if (canAskPush && !(await getExistingSubscription())) return setView("push");
    setView(null);
  }, [hidden, installEvent, forced]);

  useEffect(() => {
    // Evaluated after render so storage and browser APIs are available.
    const timer = window.setTimeout(() => void evaluate(), 0);
    const onShowInstall = () => setForced(true);
    window.addEventListener(ENGAGEMENT_EVENT, evaluate);
    window.addEventListener(SHOW_INSTALL_EVENT, onShowInstall);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(ENGAGEMENT_EVENT, evaluate);
      window.removeEventListener(SHOW_INSTALL_EVENT, onShowInstall);
    };
  }, [evaluate]);

  useEffect(() => {
    if (view) trackGrowthEvent("pwa_prompt_shown", { kind: view });
  }, [view]);

  if (hidden || !view) return null;

  async function install() {
    if (!installEvent) return;
    setStatus("busy");
    try {
      await installEvent.prompt();
      const choice = await installEvent.userChoice;
      trackGrowthEvent("pwa_install_choice", { outcome: choice.outcome });
      if (choice.outcome === "dismissed") dismiss(INSTALL_DISMISS_KEY);
    } catch {
      // The browser can refuse a second prompt; the bar simply closes.
    }
    setInstallEvent(null);
    setStatus("idle");
    setView(null);
  }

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
    setView(null);
  }

  function openInBrowser() {
    const target = buildOpenInBrowserUrl(window.location.href, navigator.userAgent);
    trackGrowthEvent("pwa_open_browser_tap", { available: target ? "yes" : "no" });
    if (!target) {
      setHandoffFailed(true);
      return;
    }
    window.location.href = target;
    // If the app stays in front, the hand-off was blocked: show the manual route.
    window.setTimeout(() => {
      if (document.visibilityState === "visible") setHandoffFailed(true);
    }, 1800);
  }

  async function copyLink() {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    const copied = await copyText(url.toString());
    trackGrowthEvent("pwa_open_browser_copy", { copied: copied ? "yes" : "no" });
    setCopyState(copied ? "copied" : "failed");
  }

  function close() {
    dismiss(view === "push" ? PUSH_DISMISS_KEY : view === "open-browser" ? OPEN_BROWSER_DISMISS_KEY : INSTALL_DISMISS_KEY);
    trackGrowthEvent("pwa_prompt_closed", { kind: view ?? "" });
    setShowIosSteps(false);
    setForced(false);
    setView(null);
  }

  const ios = isIos();
  const browserName = ios ? "Safari" : "Chrome";
  const openHint = handoffFailed
    ? ios
      ? "Tap the share or compass icon, then Open in Safari. Or copy the link and paste it in Safari."
      : "Tap the three dots, then Open in Chrome. Or copy the link and paste it in Chrome."
    : `Open SayTwist in ${browserName} to add it to your home screen. It takes two taps.`;
  const copy =
    view === "push"
      ? { title: "Get one fun twist a day", body: "A daily notification with a translator to try. Turn off any time." }
      : view === "open-browser"
        ? { title: "Keep SayTwist on your phone", body: openHint }
        : view === "install-manual"
          ? { title: "Add SayTwist to your home screen", body: "Open your browser menu (the three dots) and tap Add to Home screen." }
          : { title: "Add SayTwist to your home screen", body: "Open it in one tap, like an app. Free, no download." };

  return (
    <div
      role="dialog"
      aria-label={copy.title}
      className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="border-brand-200 mx-auto w-full max-w-md rounded-2xl border bg-white p-3 shadow-[0_10px_40px_rgba(15,23,42,0.18)]">
        <div className="flex items-start gap-3">
          <span className="bg-brand-100 text-brand-800 mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
            {view === "push" ? <Bell className="h-4 w-4" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-ink text-sm font-bold">{copy.title}</p>
            <p className="text-muted-ink mt-0.5 text-xs leading-5">{copy.body}</p>
            {status === "error" ? (
              <p className="mt-1 text-xs text-red-600">That did not work. Please try again later.</p>
            ) : null}
          </div>
          <button type="button" onClick={close} aria-label="Not now" className="text-muted-ink -mr-1 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {showIosSteps ? (
          <ol className="text-ink mt-3 space-y-2 rounded-xl bg-brand-50 p-3 text-sm">
            <li className="flex items-center gap-2">
              <span className="font-bold">1.</span> Tap <Share className="h-4 w-4" aria-hidden="true" /> <span className="font-bold">Share</span> in your browser
            </li>
            <li className="flex items-center gap-2">
              <span className="font-bold">2.</span> Choose <SquarePlus className="h-4 w-4" aria-hidden="true" /> <span className="font-bold">Add to Home Screen</span>
            </li>
            <li className="flex items-center gap-2">
              <span className="font-bold">3.</span> Tap <span className="font-bold">Add</span>
            </li>
          </ol>
        ) : null}

        <div className="mt-3 flex gap-2">
          {view === "install-android" ? (
            <button type="button" onClick={() => void install()} disabled={status === "busy"} className="bg-brand-500 min-h-11 flex-1 rounded-full px-4 text-sm font-extrabold text-white disabled:opacity-60">
              Add to home screen
            </button>
          ) : null}
          {view === "install-ios" ? (
            <button type="button" onClick={() => setShowIosSteps((open) => !open)} className="bg-brand-500 min-h-11 flex-1 rounded-full px-4 text-sm font-extrabold text-white">
              {showIosSteps ? "Got it" : "Show me how"}
            </button>
          ) : null}
          {view === "open-browser" ? (
            <>
              <button type="button" onClick={openInBrowser} className="bg-brand-500 min-h-11 flex-1 rounded-full px-4 text-sm font-extrabold text-white">
                {`Open in ${browserName}`}
              </button>
              {handoffFailed ? (
                <button type="button" onClick={() => void copyLink()} className="border-brand-200 text-brand-800 min-h-11 rounded-full border px-4 text-sm font-bold">
                  {copyState === "copied" ? "Link copied" : copyState === "failed" ? "Copy failed" : "Copy link"}
                </button>
              ) : null}
            </>
          ) : null}
          {view === "push" ? (
            <button type="button" onClick={() => void enablePush()} disabled={status === "busy"} className="bg-brand-500 min-h-11 flex-1 rounded-full px-4 text-sm font-extrabold text-white disabled:opacity-60">
              Turn on notifications
            </button>
          ) : null}
          <button type="button" onClick={close} className="text-muted-ink min-h-11 rounded-full px-4 text-sm font-bold">
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
