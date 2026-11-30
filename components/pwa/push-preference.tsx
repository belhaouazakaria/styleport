"use client";

import { useEffect, useState } from "react";

import { getExistingSubscription, unsubscribeFromPush } from "@/lib/push/client";

/** Footer control, rendered only for visitors who turned daily notifications on. */
export function PushPreference() {
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void getExistingSubscription().then((subscription) => {
      if (active) setSubscribed(Boolean(subscription));
    });
    return () => {
      active = false;
    };
  }, []);

  if (!subscribed) return null;

  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        if (await unsubscribeFromPush()) setSubscribed(false);
        setBusy(false);
      }}
      className="text-xs text-white/70 underline underline-offset-2 hover:text-white"
    >
      Daily twist notifications are on. Turn off
    </button>
  );
}
