"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { useToast } from "@/components/providers/toast-provider";

export function AdBlockNoticeToggle({ enabled, adsEnabled }: { enabled: boolean; adsEnabled: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    const response = await fetch("/api/admin/adblock-notice", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !enabled }),
    }).catch(() => null);
    const payload = response ? await response.json().catch(() => null) : null;
    setBusy(false);
    if (!response?.ok || !payload?.ok) {
      toast({ title: "Could not save", description: payload?.error?.message || "Please retry.", variant: "error" });
      return;
    }
    toast({ title: enabled ? "Notice turned off" : "Notice turned on", description: "Public pages pick this up within a minute." });
    router.refresh();
  }

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-white p-5">
      <div>
        <h2 className="font-display text-lg font-bold">Ad blocker notice is {enabled ? "on" : "off"}</h2>
        <p className="mt-1 text-xs text-muted-ink">
          Shows on every public page to visitors with an ad blocker. Skip appears after 10 seconds; a skip hides it for a day.
          {!adsEnabled ? " Ads are turned off in Settings, so the notice is not showing right now." : ""}
        </p>
      </div>
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        className={`min-h-11 rounded-xl px-4 text-sm font-semibold disabled:opacity-60 ${enabled ? "border border-border bg-white text-ink hover:bg-surface" : "bg-brand-500 text-white hover:bg-brand-600"}`}
      >
        {busy ? "Saving…" : enabled ? "Turn off" : "Turn on"}
      </button>
    </section>
  );
}
