import type { FanoutOverviewRow } from "@/lib/growth/winners/fanout";

const LABEL: Record<FanoutOverviewRow["state"], string> = {
  BOOKED: "Place booked", PIN_DRAFTED: "Pin ready for your review", APPROVED: "Approved and scheduled",
  PUBLISHED: "Published", PAST: "Slot passed, will rebook",
};
const fmt = (iso: string) => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC", hour12: false }).format(new Date(iso)) + " UTC";

export function GrowthWinnerFanoutPanel({ rows }: { rows: FanoutOverviewRow[] }) {
  if (!rows.length) return null;
  return (
    <section aria-label="Winner Pins by account" className="border-border overflow-hidden rounded-2xl border bg-white">
      <div className="border-border border-b px-5 py-4">
        <h2 className="font-display text-lg font-bold">Winner Pins: next publishing date per account</h2>
        <p className="text-muted-ink mt-1 text-xs">
          Each account gets its own Pin for a winner&apos;s translator. Dates follow the normal schedule and nothing posts without your approval.
        </p>
      </div>
      <table className="w-full text-left text-sm">
        <thead className="text-muted-ink text-xs">
          <tr><th className="px-5 py-2">Translator</th><th className="px-5 py-2">Account</th><th className="px-5 py-2">Next publishing date</th><th className="px-5 py-2">State</th></tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.translatorId + row.accountId} className="border-border border-t">
              <td className="px-5 py-3 font-semibold">{row.translatorName}</td>
              <td className="px-5 py-3">@{row.accountName}</td>
              <td className="px-5 py-3 tabular-nums"><time dateTime={row.publishAt}>{fmt(row.publishAt)}</time></td>
              <td className="px-5 py-3">{LABEL[row.state]}{row.lastErrorCode ? ` (${row.lastErrorCode})` : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
