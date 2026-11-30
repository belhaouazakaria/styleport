"use client";

import { useEffect, useState } from "react";

import { trackGrowthEvent } from "@/lib/analytics-events";
import { SHOW_INSTALL_EVENT } from "@/lib/engagement";

/** Footer link on phones that opens the add-to-home-screen prompt on demand. */
export function AddToHomeLink() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const phone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setVisible(phone && !standalone);
  }, []);

  if (!visible) return null;

  return (
    <button
      type="button"
      onClick={() => {
        trackGrowthEvent("pwa_footer_link_tap");
        window.dispatchEvent(new Event(SHOW_INSTALL_EVENT));
      }}
      className="text-xs text-white/70 underline underline-offset-2 hover:text-white"
    >
      Add to home screen
    </button>
  );
}
