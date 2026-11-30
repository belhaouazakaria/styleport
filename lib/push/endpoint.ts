/**
 * Browser push endpoints are issued by a small set of push services. The server
 * later POSTs to whatever endpoint is stored, so only these hosts are accepted;
 * anything else could turn the sender into a request forger (SSRF).
 */
const EXACT_HOSTS = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);
const HOST_SUFFIXES = [
  ".push.services.mozilla.com",
  ".push.apple.com",
  ".notify.windows.com",
];

export function isAllowedPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1024) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return EXACT_HOSTS.has(host) || HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export interface ParsedPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function parsePushSubscription(input: unknown): ParsedPushSubscription | null {
  if (!input || typeof input !== "object") return null;
  const candidate = input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const p256dh = candidate.keys?.p256dh;
  const auth = candidate.keys?.auth;
  if (!isAllowedPushEndpoint(candidate.endpoint)) return null;
  if (typeof p256dh !== "string" || p256dh.length < 80 || p256dh.length > 128 || !BASE64URL.test(p256dh)) return null;
  if (typeof auth !== "string" || auth.length < 16 || auth.length > 48 || !BASE64URL.test(auth)) return null;
  return { endpoint: candidate.endpoint, p256dh, auth };
}
