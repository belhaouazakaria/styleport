import Link from "next/link";

import { AdBlockNoticeToggle } from "@/components/admin/adblock-notice-toggle";
import { AdminTopbar } from "@/components/admin/admin-topbar";
import { ADBLOCK_RANGE_OPTIONS, getAdBlockEventStats, getAdBlockNoticeEnabled, type AdBlockWindow } from "@/lib/adblock-events";
import { getAppSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const number = (value: number) => value.toLocaleString("en-US");
const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "-");

function Stat({ label, value, hint, highlight }: { label: string; value: string; hint?: string; highlight?: boolean }) {
  return (
    <div className={`rounded-2xl border p-4 ${highlight ? "border-brand-500 bg-brand-50" : "border-border bg-white"}`}>
      <p className="text-xs font-bold uppercase tracking-wide text-muted-ink">{label}</p>
      <p className="mt-1 font-display text-3xl font-bold text-ink">{value}</p>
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

const SERIES = [
  { key: "shown", label: "Shown", className: "bg-brand-500" },
  { key: "skipped", label: "Skipped", className: "bg-accent-500" },
  { key: "disabled", label: "Disabled", className: "bg-emerald-600" },
] as const;

export default async function AdminAdBlockerPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const params = await searchParams;
  const requested = Number(params.days);
  const days = (ADBLOCK_RANGE_OPTIONS as readonly number[]).includes(requested) ? requested : 30;
  const [stats, enabled, settings] = await Promise.all([getAdBlockEventStats(days), getAdBlockNoticeEnabled(), getAppSettings()]);
  const range = stats.range;
  const converted = range.disabled + range.recovered;
  const peak = Math.max(1, ...stats.daily.map((day) => day.shown));

  const rows: Array<[string, AdBlockWindow]> = [
    ["Today", stats.today],
    ["Last 7 days", stats.week],
    ...(days === 7 ? [] : [[`Last ${days} days`, range] as [string, AdBlockWindow]]),
  ];

  return (
    <>
      <AdminTopbar title="Ad blocker" subtitle="How often visitors with an ad blocker saw the notice, and what they did." />
      <main className="space-y-6 p-4 sm:p-6">
        <AdBlockNoticeToggle enabled={enabled} adsEnabled={settings.adsEnabled} />

        <nav className="flex gap-2" aria-label="Date range">
          {ADBLOCK_RANGE_OPTIONS.map((option) => (
            <Link
              key={option}
              href={`/admin/ad-blocker?days=${option}`}
              className={`rounded-xl px-3 py-1.5 text-sm font-semibold ${option === days ? "bg-brand-500 text-white" : "border border-border bg-white text-ink hover:bg-surface"}`}
            >
              {option} days
            </Link>
          ))}
        </nav>

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Times shown" value={number(range.shown)} hint={`${number(range.uniqueShown)} different visitors`} highlight />
          <Stat label="Turned it off" value={number(converted)} hint={`${number(range.disabled)} right away, ${number(range.recovered)} on a later visit`} />
          <Stat label="Skipped" value={number(range.skipped)} hint="Clicked “nah, maybe later”" />
          <Stat
            label="Conversion"
            value={percent(range.uniqueConverted, range.uniqueShown)}
            hint="Visitors who turned it off / visitors who saw it"
          />
        </section>

        <Card
          title="Summary"
          note="Shown counts every time the notice opened (a reload counts again). Disabled = they clicked “I turned it off” and the re-check passed. Later visit = they skipped or left, then came back with the blocker off. Visitors who just closed the tab are in neither column."
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="text-xs text-muted-ink">
                <tr>
                  <th className="p-2">Period</th>
                  <th className="p-2 text-right">Shown</th>
                  <th className="p-2 text-right">Visitors</th>
                  <th className="p-2 text-right">Skipped</th>
                  <th className="p-2 text-right">Disabled</th>
                  <th className="p-2 text-right">Later visit</th>
                  <th className="p-2 text-right">Conversion</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, row]) => (
                  <tr key={label} className="border-t border-border">
                    <td className="p-2 font-medium">{label}</td>
                    <td className="p-2 text-right font-semibold">{number(row.shown)}</td>
                    <td className="p-2 text-right">{number(row.uniqueShown)}</td>
                    <td className="p-2 text-right">{number(row.skipped)}</td>
                    <td className="p-2 text-right">{number(row.disabled)}</td>
                    <td className="p-2 text-right">{number(row.recovered)}</td>
                    <td className="p-2 text-right">{percent(row.uniqueConverted, row.uniqueShown)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title={`Daily, last ${stats.daily.length} days`} note="Days are UTC.">
          <div className="mb-3 flex flex-wrap gap-4 text-xs text-muted-ink">
            {SERIES.map((series) => (
              <span key={series.key} className="flex items-center gap-1.5">
                <span className={`inline-block h-2.5 w-2.5 rounded-sm ${series.className}`} /> {series.label}
              </span>
            ))}
          </div>
          <div className="space-y-2">
            {[...stats.daily].reverse().map((day) => (
              <div key={day.date} className={`flex items-center gap-3 text-xs ${day.isToday ? "font-bold" : ""}`}>
                <span className="w-14 shrink-0 text-muted-ink">{day.isToday ? "Today" : day.date.slice(5)}</span>
                <div className="flex-1 space-y-0.5">
                  {SERIES.map((series) => (
                    <div key={series.key} className="h-2 rounded bg-surface">
                      <div className={`h-2 rounded ${series.className}`} style={{ width: `${(day[series.key] / peak) * 100}%` }} />
                    </div>
                  ))}
                </div>
                <span className="w-24 shrink-0 text-right tabular-nums">
                  {day.shown} / {day.skipped} / {day.disabled}
                </span>
              </div>
            ))}
          </div>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Pages where it showed most">
            {stats.topPages.length ? (
              <ul className="text-sm">
                {stats.topPages.map((page) => (
                  <li key={page.key} className="flex justify-between gap-3 border-t border-border py-2">
                    {page.key === "unknown" ? (
                      <span className="text-muted-ink">Unknown</span>
                    ) : (
                      <a className="truncate text-brand-600 hover:underline" href={page.key}>
                        {page.key}
                      </a>
                    )}
                    <span className="font-semibold">{number(page.shown)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-ink">Nothing in this period yet.</p>
            )}
          </Card>
          <Card title="By site">
            {stats.bySite.length ? (
              <ul className="text-sm">
                {stats.bySite.map((site) => (
                  <li key={site.key} className="flex justify-between gap-3 border-t border-border py-2">
                    <span>{site.key}</span>
                    <span className="font-semibold">{number(site.shown)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-ink">Nothing in this period yet.</p>
            )}
          </Card>
        </div>
      </main>
    </>
  );
}
