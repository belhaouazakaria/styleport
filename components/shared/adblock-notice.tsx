"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { trackGrowthEvent } from "@/lib/analytics-events";
import {
  ADBLOCK_RECHECK_KEY,
  ADBLOCK_SKIP_DELAY_MS,
  ADBLOCK_STORAGE_KEY,
  type AdBlockNoticeState,
  decideNotice,
  detectAdBlocker,
  parseNoticeState,
  shouldRunOnPath,
  skipNotice,
} from "@/lib/adblock-notice";

type EventKind = "shown" | "skipped" | "disabled" | "recovered";

function sendEvent(kind: EventKind, visitor: string) {
  try {
    trackGrowthEvent("adblock_notice", { kind });
    void fetch("/api/adblock-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, visitor, path: window.location.pathname }),
      keepalive: true,
      cache: "no-store",
    }).catch(() => undefined);
  } catch {
    // Stats must never affect the page.
  }
}

function readState(): AdBlockNoticeState {
  try {
    return parseNoticeState(window.localStorage.getItem(ADBLOCK_STORAGE_KEY));
  } catch {
    return parseNoticeState(null);
  }
}

function saveState(state: AdBlockNoticeState) {
  try {
    window.localStorage.setItem(ADBLOCK_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private mode: the notice still works, it just can't remember a skip.
  }
}

function takeRecheckFlag() {
  try {
    const value = window.sessionStorage.getItem(ADBLOCK_RECHECK_KEY) === "1";
    window.sessionStorage.removeItem(ADBLOCK_RECHECK_KEY);
    return value;
  } catch {
    return false;
  }
}

type View = "hidden" | "ask" | "stillOn" | "thanks";

/**
 * Asks visitors with an ad blocker to turn it off. Soft: a skip button shows
 * after 10 seconds, and a skip keeps the notice away for a day.
 * "I turned it off" reloads the page so the check runs fresh (blockers only
 * fully let go of a page after a reload), then counts it as disabled.
 */
export function AdBlockNotice({ enabled, previewAllowed = false }: { enabled: boolean; previewAllowed?: boolean }) {
  const pathname = usePathname() || "/";
  const [view, setView] = useState<View>("hidden");
  const [canSkip, setCanSkip] = useState(false);
  const stateRef = useRef<AdBlockNoticeState | null>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current || !shouldRunOnPath(pathname)) return;
    const preview = previewAllowed && new URLSearchParams(window.location.search).get("adblock-preview") === "1";
    if (!enabled && !preview) return;

    let cancelled = false;
    // Let the page and its ads settle before checking. Runs once per page load.
    const timer = window.setTimeout(async () => {
      if (ranRef.current) return;
      ranRef.current = true;
      const rechecking = takeRecheckFlag();
      const blocked = preview || (await detectAdBlocker());
      if (cancelled) return;
      const decision = decideNotice({ state: readState(), blocked, rechecking, now: Date.now() });
      stateRef.current = decision.state;
      saveState(decision.state);
      if (decision.show) {
        setView(decision.stillOn ? "stillOn" : "ask");
        if (!preview) sendEvent("shown", decision.state.visitor);
      } else if (decision.event) {
        sendEvent(decision.event, decision.state.visitor);
        if (decision.event === "disabled") setView("thanks");
      }
    }, 1500);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, pathname, previewAllowed]);

  const open = view === "ask" || view === "stillOn";

  useEffect(() => {
    if (!open) return;
    // The notice opens at most once per page load, so canSkip starts false here.
    const timer = window.setTimeout(() => setCanSkip(true), ADBLOCK_SKIP_DELAY_MS);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    primaryRef.current?.focus();
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (view !== "thanks") return;
    const timer = window.setTimeout(() => setView("hidden"), 5000);
    return () => window.clearTimeout(timer);
  }, [view]);

  const skip = useCallback(() => {
    const state = stateRef.current ?? readState();
    const next = skipNotice(state, Date.now());
    stateRef.current = next;
    saveState(next);
    sendEvent("skipped", next.visitor);
    setView("hidden");
  }, []);

  useEffect(() => {
    if (!open || !canSkip) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") skip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, canSkip, skip]);

  const turnedOff = () => {
    try {
      window.sessionStorage.setItem(ADBLOCK_RECHECK_KEY, "1");
    } catch {
      // Without session storage the reload still re-runs the check.
    }
    window.location.reload();
  };

  if (view === "thanks") {
    return (
      <div
        role="status"
        className="fixed inset-x-4 bottom-4 z-[100] mx-auto max-w-sm rounded-2xl border border-border bg-white p-4 text-center shadow-xl sm:inset-x-auto sm:right-4"
      >
        <p className="font-display text-base font-bold text-ink">ur a real one 🫶</p>
        <p className="mt-1 text-sm text-muted-ink">thanks for keeping this site free fr</p>
      </div>
    );
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-ink/60 p-4 backdrop-blur-sm sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="adblock-notice-title"
        aria-describedby="adblock-notice-body"
        className="w-full max-w-md rounded-3xl border border-border bg-white p-6 text-center shadow-2xl"
      >
        <p className="text-4xl" aria-hidden="true">
          {view === "stillOn" ? "😭" : "👀"}
        </p>
        <h2 id="adblock-notice-title" className="mt-2 font-display text-2xl font-bold text-ink">
          {view === "stillOn" ? "bestie it's still on" : "ok so… you're running an ad blocker"}
        </h2>
        <p id="adblock-notice-body" className="mt-3 text-base text-ink">
          {view === "stillOn"
            ? "we checked and the ads are still blocked. pause it for this site, then hit the button again 🙏"
            : "no hate fr, but ads are literally how we keep this site free and the lights on. turn it off for us? it'd be lowkey iconic 🫶"}
        </p>
        <p className="mt-3 rounded-2xl bg-muted-surface px-3 py-2 text-xs text-muted-ink">
          how: tap your ad blocker icon → pause it on this site → hit the button below
        </p>
        <button
          ref={primaryRef}
          type="button"
          onClick={turnedOff}
          className="mt-5 min-h-12 w-full rounded-2xl bg-brand-500 px-4 font-display text-base font-bold text-white transition hover:bg-brand-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-200"
        >
          I turned it off ✨
        </button>
        {/* No space is kept for the skip link: the card ends under the main button, then the row slides open. */}
        <div className={`adblock-skip-row grid ${canSkip ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
          <div className="overflow-hidden">
            {canSkip ? (
              <button
                type="button"
                onClick={skip}
                className="adblock-skip-in mt-3 min-h-10 px-3 text-sm font-semibold text-muted-ink underline-offset-4 hover:text-ink hover:underline"
              >
                nah, maybe later
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
