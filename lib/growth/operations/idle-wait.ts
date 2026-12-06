/**
 * Analytics recovery jobs run hourly (around :45) and briefly hold the
 * "Growth is not idle" guard. Creation workers used to fail instantly when they
 * collided with one, so a day's Pins silently went missing. They now wait a
 * short, bounded time for the guard to clear instead.
 */
export interface IdleWaitOptions {
  timeoutMs?: number;
  intervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_IDLE_WAIT_MS = 180_000;
export const DEFAULT_IDLE_POLL_MS = 8_000;

/** Resolves true as soon as `isIdle` returns true, false once the timeout passes. */
export async function waitForIdle(isIdle: () => Promise<boolean>, options: IdleWaitOptions = {}): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_IDLE_WAIT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_IDLE_POLL_MS;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + timeoutMs;
  for (;;) {
    if (await isIdle()) return true;
    if (now() + intervalMs > deadline) return false;
    await sleep(intervalMs);
  }
}

/**
 * Turns a thrown error into a short, non-secret reason code for logs and alerts.
 * Anything that is not already a fixed code is reported as UNEXPECTED.
 */
export function reasonCode(error: unknown): string {
  const code = /^[A-Z][A-Z0-9_]{2,80}$/;
  const message = error instanceof Error ? error.message : "";
  if (code.test(message)) return message;
  // Typed errors (for example a blocked AI spend) carry their fixed code here.
  const reason = error instanceof Error ? (error as { reason?: unknown }).reason : undefined;
  return typeof reason === "string" && code.test(reason) ? reason : "UNEXPECTED_ERROR";
}
