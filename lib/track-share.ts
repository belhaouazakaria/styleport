import { trackGrowthEvent } from "@/lib/analytics-events";
import type { ShareMethod } from "@/lib/share-events";

/** Tells the server (and GA4) that a visitor shared. Never throws, never blocks the share. */
export function trackShare(translatorSlug: string, method: ShareMethod) {
  try {
    trackGrowthEvent("translator_share", { translator_slug: translatorSlug, method });
    if (typeof window === "undefined") return;
    void fetch("/api/share-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ translatorSlug, method }),
      keepalive: true,
      cache: "no-store",
    }).catch(() => undefined);
  } catch {
    // Analytics must never affect sharing.
  }
}

const MIN_TRIP_MS = 8_000;

/**
 * For shares that open Pinterest (no completion callback): count the share only
 * once the visitor has really been away for a few seconds and comes back, so a
 * tap that goes nowhere is not reported as a share.
 */
export function trackShareAfterTrip(translatorSlug: string, method: ShareMethod) {
  if (typeof window === "undefined") return;
  let leftAt: number | null = null;
  let done = false;
  const cleanup = () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("blur", leave);
    window.removeEventListener("focus", back);
    window.removeEventListener("pageshow", back);
    window.clearTimeout(timer);
  };
  const leave = () => {
    if (leftAt === null) leftAt = Date.now();
  };
  const back = () => {
    if (done || leftAt === null || document.visibilityState === "hidden") return;
    const away = Date.now() - leftAt;
    leftAt = null;
    if (away >= MIN_TRIP_MS) {
      done = true;
      cleanup();
      trackShare(translatorSlug, method);
    }
  };
  const onVisibility = () => (document.visibilityState === "hidden" ? leave() : back());
  const timer = window.setTimeout(cleanup, 30 * 60_000);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("blur", leave);
  window.addEventListener("focus", back);
  window.addEventListener("pageshow", back);
}
