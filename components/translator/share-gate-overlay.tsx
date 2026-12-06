import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { GateCopy } from "@/lib/share-copy";
import type { ShareUnlockStatus } from "@/components/translator/use-share-unlock";

const HINTS: Partial<Record<ShareUnlockStatus, string>> = {
  waiting: "Finish sharing on Pinterest, then come back here.",
  early: "That was quick. Save the pin on Pinterest, then come back to reveal it.",
  retry: "That share expired. Tap share to try again.",
};

/** Sits over the blurred result until the visitor has shared it. Built for thumbs: one large button. */
export function ShareGateOverlay({
  status,
  preparing,
  icon,
  copy,
  onShare,
  onRevealNow,
}: {
  status: ShareUnlockStatus;
  preparing: boolean;
  icon: ReactNode;
  copy: GateCopy;
  onShare: () => void;
  onRevealNow: () => void;
}) {
  const checking = status === "checking";
  const waiting = status === "waiting" || status === "early";
  const hint = HINTS[status];
  return (
    <div
      role="group"
      aria-label="Share to reveal your result"
      className="bg-brand-50/80 absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 rounded-[1.25rem] px-5 py-8 text-center backdrop-blur-[2px]"
    >
      <p className="font-display text-ink text-xl leading-tight font-bold">{copy.title}</p>
      <p className="text-ink/80 max-w-xs text-sm leading-5">{copy.body}</p>
      <Button
        type="button"
        onClick={onShare}
        disabled={preparing || checking}
        className="min-h-14 w-full max-w-xs rounded-2xl bg-[#E60023] text-base font-extrabold text-white shadow-[0_5px_0_#a8001a] hover:bg-[#cc001f] focus-visible:ring-[#E60023]/60 disabled:bg-[#E60023]/65 disabled:text-white motion-safe:animate-pulse"
      >
        {preparing || checking ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
        {checking ? "Checking your share..." : preparing ? "Preparing your pin..." : waiting ? "Open Pinterest again" : copy.button}
      </Button>
      <p className="text-muted-ink max-w-xs text-xs" aria-live="polite">
        {hint ?? ""}
      </p>
      {status !== "idle" && !checking ? (
        <button type="button" onClick={onRevealNow} className="text-ink text-sm font-bold underline underline-offset-4">
          I&apos;ve shared it, reveal my result
        </button>
      ) : null}
    </div>
  );
}
