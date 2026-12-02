import type { getShareUnlockStats } from "@/lib/share-unlock/service";

type Stats = Awaited<ReturnType<typeof getShareUnlockStats>>;

function Row({ label, started, confirmed }: { label: string; started: number; confirmed: number }) {
  const rate = started > 0 ? Math.round((confirmed / started) * 100) : 0;
  return (
    <tr className="border-border border-t">
      <td className="p-3 font-medium">{label}</td>
      <td className="p-3">{started}</td>
      <td className="p-3 font-semibold">{confirmed}</td>
      <td className="p-3">{started > 0 ? `${rate}%` : "-"}</td>
    </tr>
  );
}

export function ShareUnlockStats({ stats }: { stats: Stats }) {
  return (
    <section className="border-border mb-6 rounded-2xl border bg-white p-4 sm:p-5">
      <h2 className="font-display text-lg font-bold">Pinterest share to reveal</h2>
      <p className="text-muted-ink mt-1 text-sm">
        &ldquo;Confirmed&rdquo; means the visitor left for at least 8 seconds after tapping share and came back. Pinterest does not report whether a pin was
        saved, so see Google Analytics for visits with utm_medium=user_share to measure real reach. {stats.confirmedAll} confirmed shares in total.
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-sm">
          <thead className="text-muted-ink text-xs">
            <tr>
              <th className="p-3">Period</th>
              <th className="p-3">Started</th>
              <th className="p-3">Confirmed</th>
              <th className="p-3">Completion</th>
            </tr>
          </thead>
          <tbody>
            <Row label="Last 24 hours" {...stats.day} />
            <Row label="Last 7 days" {...stats.week} />
            <Row label="Last 30 days" {...stats.month} />
          </tbody>
        </table>
      </div>
      {stats.topTranslators.length ? (
        <p className="text-muted-ink mt-3 text-xs">
          Most shared (30 days): {stats.topTranslators.map((item) => `${item.slug} (${item.shares})`).join(", ")}
        </p>
      ) : null}
    </section>
  );
}
