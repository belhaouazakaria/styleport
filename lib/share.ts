import { copyText } from "@/lib/copy-text";

export type ShareOutcome = "shared" | "copied" | "cancelled" | "failed";

/**
 * Shares a link with the phone's own share sheet when the browser has one
 * (it lists Pinterest, Messages and more), and otherwise copies the link so
 * something visible always happens. Must be called from a tap handler.
 */
export async function shareLink(data: { title: string; text: string; url: string }): Promise<ShareOutcome> {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share(data);
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      // Share sheet unavailable in this webview; fall through to copying.
    }
  }
  return (await copyText(data.url)) ? "copied" : "failed";
}

/** Phones and tablets: where Pinterest's pin-creation web page hands off to the app and loses the pin. */
export function isTouchDevice() {
  if (typeof window === "undefined") return false;
  return Boolean(window.matchMedia?.("(pointer: coarse)").matches);
}

export function canUseShareSheet() {
  return typeof navigator !== "undefined" && typeof navigator.share === "function" && isTouchDevice();
}
