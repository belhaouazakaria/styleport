"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { startInstallPromptCapture } from "@/lib/install-prompt";
import { refreshSubscription, registerServiceWorker } from "@/lib/push/client";

/**
 * Registers the service worker, captures Chrome's install event for the
 * install card, and keeps an existing push subscription fresh. The install
 * guide and the daily-twist opt-in are inline cards under the translation
 * result (no pop-ups).
 */
export function PwaPrompts() {
  const pathname = usePathname() || "/";
  const hidden = pathname.startsWith("/admin") || pathname.startsWith("/login");

  useEffect(() => {
    if (hidden) return;
    startInstallPromptCapture();
    void registerServiceWorker().then(() => refreshSubscription());
  }, [hidden]);

  return null;
}
