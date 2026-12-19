/**
 * Browser-side logic for the ad blocker notice. Kept free of React and Node so
 * it can be unit tested.
 */
export const ADBLOCK_STORAGE_KEY = "saytwist:adblock";
export const ADBLOCK_RECHECK_KEY = "saytwist:adblock-recheck";
/** After "maybe later" the notice stays away this long. */
export const ADBLOCK_SKIP_COOLDOWN_MS = 24 * 60 * 60 * 1000;
/** The skip button appears only after the notice has been up this long. */
export const ADBLOCK_SKIP_DELAY_MS = 10_000;

export interface AdBlockNoticeState {
  /** Random anonymous id, only used to count different visitors. */
  visitor: string;
  /** No notice before this time (ms epoch). */
  skippedUntil: number;
  /** A blocker was seen on an earlier visit and not yet confirmed off. */
  flagged: boolean;
}

export function newVisitorId(random: () => number = Math.random): string {
  const cryptoApi = typeof globalThis.crypto !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID().replace(/-/g, "");
  let id = "";
  while (id.length < 24) id += Math.floor(random() * 36).toString(36);
  return id;
}

export function parseNoticeState(raw: string | null | undefined, makeId: () => string = newVisitorId): AdBlockNoticeState {
  try {
    const value = JSON.parse(raw ?? "") as Partial<AdBlockNoticeState>;
    return {
      visitor: typeof value.visitor === "string" && /^[a-z0-9]{8,40}$/i.test(value.visitor) ? value.visitor : makeId(),
      skippedUntil: Number.isFinite(value.skippedUntil) ? Number(value.skippedUntil) : 0,
      flagged: value.flagged === true,
    };
  } catch {
    return { visitor: makeId(), skippedUntil: 0, flagged: false };
  }
}

export type NoticeDecision =
  /** No blocker. `event` is set when this visitor had one before and turned it off. */
  | { show: false; event: "disabled" | "recovered" | null; state: AdBlockNoticeState }
  /** Blocker found. `stillOn` is true right after the visitor said they turned it off. */
  | { show: true; stillOn: boolean; state: AdBlockNoticeState }
  /** Blocker found, but the visitor skipped less than a day ago. */
  | { show: false; event: null; cooldown: true; state: AdBlockNoticeState };

/**
 * What to do after a detection run.
 * - `rechecking`: the page was reloaded by the "I turned it off" button.
 */
export function decideNotice(input: { state: AdBlockNoticeState; blocked: boolean; rechecking: boolean; now: number }): NoticeDecision {
  const { state, blocked, rechecking, now } = input;
  if (!blocked) {
    const event = rechecking ? "disabled" : state.flagged ? "recovered" : null;
    return { show: false, event, state: { ...state, flagged: false } };
  }
  const flaggedState = { ...state, flagged: true };
  if (!rechecking && state.skippedUntil > now) {
    return { show: false, event: null, cooldown: true, state: flaggedState };
  }
  return { show: true, stillOn: rechecking, state: flaggedState };
}

export function skipNotice(state: AdBlockNoticeState, now: number): AdBlockNoticeState {
  return { ...state, skippedUntil: now + ADBLOCK_SKIP_COOLDOWN_MS };
}

export function shouldRunOnPath(pathname: string) {
  return !(pathname.startsWith("/admin") || pathname.startsWith("/login") || pathname.startsWith("/api"));
}

const BAIT_CLASSES = "adsbox ad-banner ad-placement pub_300x250 textads banner-ads ad-unit";
const PROBE_URL = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js";

function baitIsHidden(bait: HTMLElement) {
  if (!bait.isConnected || bait.offsetParent === null || bait.offsetHeight === 0 || bait.clientHeight === 0) return true;
  const style = window.getComputedStyle(bait);
  return style.display === "none" || style.visibility === "hidden";
}

/**
 * True when an ad blocker is active. Two signals:
 * 1. a bait element with ad-like class names gets hidden by cosmetic filters;
 * 2. a request to Google's ad script is refused by network filters.
 * A slow network counts as "not blocked" so nobody is accused by mistake.
 */
export async function detectAdBlocker(timeoutMs = 4000): Promise<boolean> {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;

  const bait = document.createElement("div");
  bait.className = BAIT_CLASSES;
  bait.setAttribute("aria-hidden", "true");
  bait.style.cssText = "position:absolute!important;left:-10000px!important;top:-10000px!important;width:1px!important;height:1px!important;";
  bait.innerHTML = "&nbsp;";
  document.body.appendChild(bait);

  const probe = new Promise<boolean>((resolve) => {
    const timer = window.setTimeout(() => resolve(false), timeoutMs);
    fetch(`${PROBE_URL}?_=${Date.now()}`, { method: "HEAD", mode: "no-cors", cache: "no-store", credentials: "omit" })
      .then(() => resolve(false))
      .catch(() => resolve(true))
      .finally(() => window.clearTimeout(timer));
  });

  await new Promise((resolve) => window.setTimeout(resolve, 150));
  const hidden = baitIsHidden(bait);
  bait.remove();
  if (hidden) return true;
  return probe;
}
