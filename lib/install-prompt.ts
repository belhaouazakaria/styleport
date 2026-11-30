import { trackGrowthEvent } from "@/lib/analytics-events";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const INSTALLED_KEY = "saytwist:pwa-installed";

let deferred: BeforeInstallPromptEvent | null = null;
let started = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

/**
 * Chrome fires `beforeinstallprompt` once, early. Capture it for the whole
 * session so the install card can use it whenever it appears.
 */
export function startInstallPromptCapture() {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    try {
      window.localStorage.setItem(INSTALLED_KEY, "1");
    } catch {
      // Storage may be blocked; the card then simply keeps showing.
    }
    trackGrowthEvent("pwa_installed");
    emit();
  });
}

export function subscribeInstallPrompt(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function canPromptInstall() {
  return deferred !== null;
}

export function wasInstalledHere() {
  try {
    return window.localStorage.getItem(INSTALLED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Shows Chrome's own install dialog. Returns what the visitor chose. */
export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const event = deferred;
  if (!event) return "unavailable";
  deferred = null;
  emit();
  try {
    await event.prompt();
    const choice = await event.userChoice;
    trackGrowthEvent("pwa_install_choice", { outcome: choice.outcome });
    return choice.outcome;
  } catch {
    return "unavailable";
  }
}
