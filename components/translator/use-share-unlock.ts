"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { trackGrowthEvent } from "@/lib/analytics-events";
import { trackShare } from "@/lib/track-share";
import { isInAppBrowser } from "@/lib/in-app-browser";
import { SHARE_MIN_AWAY_MS } from "@/lib/share-unlock/constants";
import {
  EMPTY_GATE,
  GATE_STORAGE_KEY,
  isLocked,
  parseGate,
  registerResult,
  unlockResult,
  type GateConfig,
  type GateState,
} from "@/lib/share-unlock/gate";
import { useLocalStorage } from "@/hooks/use-local-storage";

export type ShareUnlockStatus = "idle" | "waiting" | "checking" | "early" | "retry";

/** Ignore blips (tapping an ad frame, a notification) that are not a real trip to Pinterest. */
const MIN_REAL_TRIP_MS = 1_500;

function readGate(): GateState {
  try {
    // useLocalStorage stores the JSON text as a JSON string, so unwrap it first.
    const stored = window.localStorage.getItem(GATE_STORAGE_KEY);
    return parseGate(stored ? (JSON.parse(stored) as string) : "");
  } catch {
    return EMPTY_GATE;
  }
}

function postGateEvent(translatorSlug: string, kind: "shown" | "skipped") {
  try {
    void fetch("/api/share-unlock/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ translatorSlug, kind }),
      keepalive: true,
      cache: "no-store",
    }).catch(() => undefined);
  } catch {
    // Analytics only.
  }
}

async function postJson(url: string, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json() as Promise<{ ok?: boolean; data?: Record<string, unknown> } & Record<string, unknown>>;
}

/**
 * "Share on Pinterest to reveal" gate. A share counts only when the visitor
 * leaves the page for a few seconds after tapping share and then comes back,
 * and the server confirms the same minimum time, once per share. Pinterest
 * gives no completion callback, so this filters taps that bounce straight back
 * but cannot prove a pin was saved.
 */
export function useShareUnlock(options: {
  config: GateConfig;
  translatorSlug: string;
  outputText: string;
  onUnlocked?: () => void;
}) {
  const { config, translatorSlug, outputText, onUnlocked } = options;
  const [raw, setRaw] = useLocalStorage<string>(GATE_STORAGE_KEY, "");
  const gate = useMemo(() => (raw ? parseGate(raw) : EMPTY_GATE), [raw]);
  const [status, setStatus] = useState<ShareUnlockStatus>("idle");
  const tokenRef = useRef<Promise<string | null> | null>(null);
  const awayStartRef = useRef<number | null>(null);
  const resolvedOnMountRef = useRef(false);
  const channelRef = useRef<"pin" | "sheet">("pin");
  const onUnlockedRef = useRef(onUnlocked);
  useEffect(() => {
    onUnlockedRef.current = onUnlocked;
  }, [onUnlocked]);

  const commit = useCallback(
    (next: GateState) => {
      setRaw(JSON.stringify(next));
    },
    [setRaw],
  );

  const locked = isLocked(gate, config, outputText);

  /** Counts a fresh result; returns true when it has been locked. */
  const registerFreshResult = useCallback(
    (output: string) => {
      if (isInAppBrowser()) return false;
      const before = readGate();
      // A locked result replaced by a new one means the visitor moved on without sharing.
      if (before.lockedOutput !== null && before.lockedOutput !== output) postGateEvent(translatorSlug, "skipped");
      const next = registerResult(before, config, output, Date.now());
      commit(next);
      setStatus("idle");
      if (next.lockedOutput !== null) {
        trackGrowthEvent("share_gate_shown", { translator_slug: translatorSlug });
        postGateEvent(translatorSlug, "shown");
        return true;
      }
      return false;
    },
    [commit, config, translatorSlug],
  );

  const unlock = useCallback(() => {
    commit(unlockResult(readGate(), config, Date.now()));
    setStatus("idle");
    awayStartRef.current = null;
    tokenRef.current = null;
    trackGrowthEvent("share_gate_unlocked", { translator_slug: translatorSlug });
    onUnlockedRef.current?.();
  }, [commit, config, translatorSlug]);

  const confirm = useCallback(
    async (awayMs: number) => {
      setStatus("checking");
      const token = (await tokenRef.current?.catch(() => null)) ?? readGate().pending?.token ?? null;
      if (!token) {
        // The share could not be recorded (offline, server down): do not punish the visitor.
        unlock();
        return;
      }
      try {
        const payload = await postJson("/api/share-unlock/confirm", { token, awaySeconds: Math.round(awayMs / 1000) });
        const data = (payload.data ?? payload) as { outcome?: string; unlocked?: boolean };
        if (data.unlocked) {
          // A server-confirmed share is the one real share count.
          if (data.outcome === "CONFIRMED") trackShare(translatorSlug, channelRef.current === "sheet" ? "share_sheet" : "pinterest_gate");
          unlock();
        } else if (data.outcome === "TOO_EARLY") {
          setStatus("early");
        } else {
          setStatus("retry");
        }
      } catch {
        unlock();
      }
    },
    [unlock, translatorSlug],
  );

  const waiting = status === "waiting" || status === "early";

  useEffect(() => {
    if (!waiting) return;
    const leave = () => {
      if (awayStartRef.current === null) awayStartRef.current = Date.now();
    };
    const back = () => {
      const started = awayStartRef.current;
      if (started === null) return;
      if (document.visibilityState === "hidden") return;
      awayStartRef.current = null;
      const away = Date.now() - started;
      if (away >= SHARE_MIN_AWAY_MS) {
        void confirm(away);
      } else if (away >= MIN_REAL_TRIP_MS) {
        setStatus("early");
      }
    };
    const onVisibility = () => (document.visibilityState === "hidden" ? leave() : back());
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", leave);
    window.addEventListener("focus", back);
    window.addEventListener("pageshow", back);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", back);
      window.removeEventListener("pageshow", back);
    };
  }, [waiting, confirm]);

  // The browser may have discarded the page while the visitor was on Pinterest
  // (or the share opened in this tab): finish what was started once it reloads.
  useEffect(() => {
    if (resolvedOnMountRef.current) return;
    resolvedOnMountRef.current = true;
    const state = readGate();
    if (!state.pending || state.lockedOutput === null) return;
    const age = Date.now() - state.pending.startedAt;
    if (age >= SHARE_MIN_AWAY_MS) {
      queueMicrotask(() => void confirm(age));
    }
  }, [confirm]);

  const cancelShare = useCallback(() => {
    commit({ ...readGate(), pending: null });
    awayStartRef.current = null;
    tokenRef.current = null;
    setStatus("idle");
  }, [commit]);

  /**
   * Call from the tap handler: `open` must open Pinterest (or the share sheet)
   * synchronously. A share sheet reports back: cancelling leaves the result
   * locked, completing it counts as the visitor having gone to Pinterest.
   */
  const beginShare = useCallback(
    (open: () => void | Promise<string>, channel: "pin" | "sheet" = "pin") => {
      channelRef.current = channel;
      let wentHidden = false;
      const markHidden = () => {
        if (document.visibilityState === "hidden") wentHidden = true;
      };
      document.addEventListener("visibilitychange", markHidden);
      window.setTimeout(() => document.removeEventListener("visibilitychange", markHidden), 120_000);
      const opened = open();
      const startedAt = Date.now();
      if (opened && typeof opened.then === "function") {
        void opened.then((outcome) => {
          const elapsed = Date.now() - startedAt;
          // iOS reports "cancelled" when the visitor hands off to the Pinterest app or an
          // extension, so a long enough trip (or leaving the page) still counts as a share.
          const realTrip = elapsed >= 5_000 || wentHidden;
          if (outcome === "failed" || (outcome === "cancelled" && !realTrip)) {
            cancelShare();
          } else if (outcome === "shared" || outcome === "cancelled") {
            const wait = Math.max(0, SHARE_MIN_AWAY_MS - (Date.now() - startedAt)) + 300;
            window.setTimeout(() => {
              if (readGate().pending) void confirm(Date.now() - startedAt);
            }, wait);
          }
        });
      }
      awayStartRef.current = Date.now();
      setStatus("waiting");
      trackGrowthEvent("share_gate_started", { translator_slug: translatorSlug });
      commit({ ...readGate(), pending: { token: null, startedAt: Date.now() } });
      tokenRef.current = postJson("/api/share-unlock/start", { translatorSlug, channel })
        .then((payload) => {
          const data = (payload.data ?? payload) as { token?: string };
          const token = typeof data.token === "string" ? data.token : null;
          if (token) commit({ ...readGate(), pending: { token, startedAt: readGate().pending?.startedAt ?? Date.now() } });
          return token;
        })
        .catch(() => null);
    },
    [cancelShare, commit, confirm, translatorSlug],
  );

  /** Safety net: shares cannot be verified, so a visitor who says they shared is never left stuck. */
  const revealNow = useCallback(() => {
    unlock();
  }, [unlock]);

  return { locked, status, registerFreshResult, beginShare, revealNow };
}
