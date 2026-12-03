import { AdminTopbar } from "@/components/admin/admin-topbar";
import { SHARE_METHOD_LABELS, getShareEventStats, type ShareMethod } from "@/lib/share-events";
import { getShareUnlockStats } from "@/lib/share-unlock/service";

export const dynamic = "force-dynamic";

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-border bg-white p-4">
      <p className="text-xs font-bold uppercase tracking-wide text-muted-ink">{label}</p>
      <p className="mt-1 font-display text-3xl font-bold text-ink">{value.toLocaleString("en-US")}</p>
    </div>
  );
}

export default async function AdminSharesPage() {
  const [stats, gate] = await Promise.all([getShareEventStats(), getShareUnlockStats()]);
  const peak = Math.max(1, ...stats.daily.map((day) => day.shares));

  return (
    <>
      <AdminTopbar title="Shares" subtitle="How many times visitors shared your translators, on every channel." />
      <main className="space-y-6 p-4 sm:p-6">
        <section className="grid gap-3 sm:grid-cols-4">
          <Stat label="Last 24 hours" value={stats.day} />
          <Stat label="Last 7 days" value={stats.week} />
          <Stat label="Last 30 days" value={stats.month} />
          <Stat label="Since tracking began" value={stats.allTime} />
        </section>

        <section className="rounded-2xl border border-border bg-white p-5">
          <h2 className="font-display text-lg font-bold">By share option (30 days)</h2>
          {stats.byMethod.length ? (
            <table className="mt-3 w-full text-left text-sm">
              <tbody>
                {stats.byMethod.map((row) => (
                  <tr key={row.method} className="border-t border-border">
                    <td className="p-3 font-medium">{SHARE_METHOD_LABELS[row.method as ShareMethod] ?? row.method}</td>
                    <td className="p-3 font-semibold">{row.shares}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="mt-2 text-sm text-muted-ink">No shares recorded yet. Tracking starts with this release.</p>
          )}
          <p className="mt-3 text-xs text-muted-ink">
            Pinterest options count taps on the share button, because Pinterest never reports whether a pin was saved. The phone share sheet and copy link count only
            when the share actually completed (cancelled shares are not counted). The share sheet covers every app on the phone, such as WhatsApp or Messages, but
            does not say which one was picked.
          </p>
        </section>

        <section className="rounded-2xl border border-border bg-white p-5">
          <h2 className="font-display text-lg font-bold">Last 14 days</h2>
          <div className="mt-3 space-y-1">
            {stats.daily.map((day) => (
              <div key={day.date} className="flex items-center gap-3 text-xs">
                <span className="w-20 text-muted-ink">{day.date.slice(5)}</span>
                <div className="h-3 flex-1 rounded bg-surface">
                  <div className="h-3 rounded bg-brand-500" style={{ width: `${(day.shares / peak) * 100}%` }} />
                </div>
                <span className="w-8 text-right font-semibold">{day.shares}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-white p-5">
          <h2 className="font-display text-lg font-bold">Most shared translators (30 days)</h2>
          {stats.topTranslators.length ? (
            <ol className="mt-3 space-y-1 text-sm">
              {stats.topTranslators.map((row) => (
                <li key={row.slug} className="flex justify-between border-t border-border py-2">
                  <a className="font-medium text-brand-600 hover:underline" href={`/translators/${row.slug}`}>
                    {row.slug}
                  </a>
                  <span className="font-semibold">{row.shares}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-sm text-muted-ink">Nothing yet.</p>
          )}
        </section>

        <p className="text-xs text-muted-ink">
          Share-to-reveal (Pinterest gate) confirmed shares, 30 days: {gate.month.confirmed} of {gate.month.started} started. See Settings for the gate controls.
        </p>
      </main>
    </>
  );
}
