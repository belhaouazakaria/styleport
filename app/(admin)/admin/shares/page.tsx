import { AdminTopbar } from "@/components/admin/admin-topbar";
import { SHARE_METHOD_LABELS, getShareEventStats, type ShareBreakdownRow, type ShareMethod } from "@/lib/share-events";
import { getGateEventCounts, getShareUnlockStats } from "@/lib/share-unlock/service";

export const dynamic = "force-dynamic";

const number = (value: number) => value.toLocaleString("en-US");

function Stat({ label, value, hint, highlight }: { label: string; value: number; hint?: string; highlight?: boolean }) {
  return (
    <div className={`rounded-2xl border p-4 ${highlight ? "border-brand-500 bg-brand-50" : "border-border bg-white"}`}>
      <p className="text-xs font-bold uppercase tracking-wide text-muted-ink">{label}</p>
      <p className="mt-1 font-display text-3xl font-bold text-ink">{number(value)}</p>
      {hint ? <p className="mt-1 text-xs text-muted-ink">{hint}</p> : null}
    </div>
  );
}

function Card({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-white p-5">
      <h2 className="font-display text-lg font-bold">{title}</h2>
      {note ? <p className="mt-1 text-xs text-muted-ink">{note}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function BreakdownTable({ rows, label, render }: { rows: ShareBreakdownRow[]; label: string; render: (key: string) => React.ReactNode }) {
  if (!rows.length) return <p className="text-sm text-muted-ink">Nothing in the last 30 days.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[360px] text-left text-sm">
        <thead className="text-xs text-muted-ink">
          <tr>
            <th className="p-2">{label}</th>
            <th className="p-2 text-right">Today</th>
            <th className="p-2 text-right">7 days</th>
            <th className="p-2 text-right">30 days</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-border">
              <td className="p-2 font-medium">{render(row.key)}</td>
              <td className="p-2 text-right font-semibold">{row.today}</td>
              <td className="p-2 text-right">{row.week}</td>
              <td className="p-2 text-right">{row.month}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function time(ms: number) {
  return new Date(ms).toISOString().replace("T", " ").slice(5, 16) + " UTC";
}

export default async function AdminSharesPage() {
  const [stats, gate, gateEvents] = await Promise.all([getShareEventStats(), getShareUnlockStats(), getGateEventCounts().catch(() => null)]);
  const peak = Math.max(1, ...stats.daily.map((day) => day.shares));

  return (
    <>
      <AdminTopbar title="Shares" subtitle="Every time a visitor shared a translator, on any option and any of your sites." />
      <main className="space-y-6 p-4 sm:p-6">
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Stat label="Today" value={stats.today} hint="Since 00:00 UTC" highlight />
          <Stat label="Yesterday" value={stats.yesterday} />
          <Stat label="Last 7 days" value={stats.week} />
          <Stat label="Last 30 days" value={stats.month} />
          <Stat label="All time" value={stats.allTime} hint="Since tracking began" />
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="By share option" note="Pinterest options count taps on the button. Share sheet and copy link count only completed shares.">
            <BreakdownTable
              rows={stats.byMethod}
              label="Option"
              render={(key) => SHARE_METHOD_LABELS[key as ShareMethod] ?? key}
            />
          </Card>
          <Card title="By site" note="Which site the visitor was on. Shares before this was tracked show as unknown.">
            <BreakdownTable rows={stats.bySite} label="Site" render={(key) => (key === "unknown" ? "Unknown (older shares)" : key)} />
          </Card>
        </div>

        <Card title="Last 14 days">
          <div className="space-y-1">
            {stats.daily.map((day) => (
              <div key={day.date} className={`flex items-center gap-3 text-xs ${day.isToday ? "font-bold" : ""}`}>
                <span className="w-24 text-muted-ink">{day.isToday ? "Today" : day.date.slice(5)}</span>
                <div className="h-3 flex-1 rounded bg-surface">
                  <div className="h-3 rounded bg-brand-500" style={{ width: `${(day.shares / peak) * 100}%` }} />
                </div>
                <span className="w-8 text-right font-semibold">{day.shares}</span>
              </div>
            ))}
          </div>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Most shared translators">
            <BreakdownTable
              rows={stats.topTranslators}
              label="Translator"
              render={(key) => (
                <a className="text-brand-600 hover:underline" href={`/translators/${key}`}>
                  {key}
                </a>
              )}
            />
          </Card>
          <Card title="Latest shares" note="The 20 most recent, newest first.">
            {stats.recent.length ? (
              <ul className="space-y-1 text-sm">
                {stats.recent.map((event, index) => (
                  <li key={`${event.at}-${index}`} className="flex flex-wrap justify-between gap-x-3 border-t border-border py-2">
                    <span className="font-medium">{event.slug}</span>
                    <span className="text-xs text-muted-ink">
                      {SHARE_METHOD_LABELS[event.method as ShareMethod] ?? event.method}
                      {event.host ? ` · ${event.host}` : ""} · {time(event.at)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-ink">No shares yet.</p>
            )}
          </Card>
        </div>

        <Card
          title="Share to reveal (Pinterest)"
          note="Shown = a locked result was displayed. Started = they tapped share. Confirmed = they left for at least 8 seconds and came back. Skipped = they moved on to a new result without sharing. Shown and Skipped count from the day this update went live. Turn it on or off in Settings."
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[360px] text-left text-sm">
              <thead className="text-xs text-muted-ink">
                <tr>
                  <th className="p-2">Period</th>
                  <th className="p-2 text-right">Shown</th>
                  <th className="p-2 text-right">Skipped</th>
                  <th className="p-2 text-right">Started</th>
                  <th className="p-2 text-right">Confirmed</th>
                  <th className="p-2 text-right">Shared / shown</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ["Today", gate.today],
                  ["Last 7 days", gate.week],
                  ["Last 30 days", gate.month],
                ].map(([label, row], index) => {
                  const r = row as { started: number; confirmed: number };
                  const g = gateEvents ? [gateEvents.today, gateEvents.week, gateEvents.month][index] : null;
                  return (
                    <tr key={label as string} className="border-t border-border">
                      <td className="p-2 font-medium">{label as string}</td>
                      <td className="p-2 text-right">{g ? g.shown : "-"}</td>
                      <td className="p-2 text-right">{g ? g.skipped : "-"}</td>
                      <td className="p-2 text-right">{r.started}</td>
                      <td className="p-2 text-right font-semibold">{r.confirmed}</td>
                      <td className="p-2 text-right">{g && g.shown > 0 ? `${Math.round((r.confirmed / g.shown) * 100)}%` : "-"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted-ink">{number(gate.confirmedAll)} confirmed in total.</p>
        </Card>
      </main>
    </>
  );
}
