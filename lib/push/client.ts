/** Browser-side helpers for the service worker and web push subscription. */

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  } catch {
    return null;
  }
}

function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padded = value + "=".repeat((4 - (value.length % 4)) % 4);
  const raw = window.atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

async function postJson(path: string, body: unknown): Promise<boolean> {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function getExistingSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  try {
    const registration = await navigator.serviceWorker.ready;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

/** Call only from a user gesture: it triggers the browser permission prompt. */
export async function subscribeToPush(): Promise<"granted" | "denied" | "error"> {
  if (!pushSupported()) return "error";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return "denied";
  try {
    const keyResponse = await fetch("/api/push/key", { cache: "no-store" });
    const keyPayload = (await keyResponse.json()) as { ok?: boolean; key?: string };
    if (!keyResponse.ok || !keyPayload.key) return "error";
    const registration = await navigator.serviceWorker.ready;
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyPayload.key),
      }));
    return (await postJson("/api/push/subscribe", { subscription: subscription.toJSON() })) ? "granted" : "error";
  } catch {
    return "error";
  }
}

export async function unsubscribeFromPush(): Promise<boolean> {
  const subscription = await getExistingSubscription();
  if (!subscription) return true;
  const endpoint = subscription.endpoint;
  await postJson("/api/push/unsubscribe", { endpoint });
  try {
    return await subscription.unsubscribe();
  } catch {
    return false;
  }
}

/** Re-sends an existing subscription so the server record stays current. */
export async function refreshSubscription(): Promise<void> {
  const subscription = await getExistingSubscription();
  if (subscription) await postJson("/api/push/subscribe", { subscription: subscription.toJSON() });
}
