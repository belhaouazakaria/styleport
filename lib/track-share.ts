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
