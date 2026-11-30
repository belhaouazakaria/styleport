/**
 * Counts successful translations in this browser so the install and
 * notification prompts appear only after the visitor has seen real value.
 * Stored locally only; never sent anywhere.
 */
export const ENGAGEMENT_EVENT = "saytwist:engagement";
const COUNT_KEY = "saytwist:translation-count";

export function readTranslationCount(): number {
  try {
    const value = Number.parseInt(window.localStorage.getItem(COUNT_KEY) || "0", 10);
    return Number.isFinite(value) && value > 0 ? Math.min(value, 1000) : 0;
  } catch {
    return 0;
  }
}

export function recordTranslation() {
  try {
    window.localStorage.setItem(COUNT_KEY, String(readTranslationCount() + 1));
    window.dispatchEvent(new Event(ENGAGEMENT_EVENT));
  } catch {
    // Storage may be blocked; prompts simply never appear.
  }
}

/** Fired by the footer link to open the install prompt on demand, ignoring snoozes. */
export const SHOW_INSTALL_EVENT = "saytwist:show-install";
