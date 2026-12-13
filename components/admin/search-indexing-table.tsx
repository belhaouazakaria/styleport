"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { ExternalLink, Lock, Search, Upload } from "lucide-react";

import { decodeKeywordPlannerBytes } from "@/lib/seo/keyword-planner";
import type {
  DecisionResult,
  KeywordImportResult,
  SearchIndexingAction,
  SearchIndexingAdminData,
  SearchIndexingAdminRow,
} from "@/lib/seo/search-indexing-admin";

type Filter = "all" | "new" | "undecided" | "volume" | "search" | "pending" | "indexed" | "live" | "no-page" | "locked" | "linked" | "unlinked";
type Sort = "volume" | "impressions" | "uses" | "newest" | "name";

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "all", label: "All translators" },
  { value: "new", label: "New, not decided" },
  { value: "undecided", label: "Never decided" },
  { value: "volume", label: "Has search volume" },
  { value: "search", label: "Has Search Console impressions" },
  { value: "pending", label: "Waiting for content" },
  { value: "indexed", label: "Set to Index" },
  { value: "live", label: "Live in search" },
  { value: "no-page", label: "No unique page" },
  { value: "locked", label: "Policy locked" },
  { value: "linked", label: "Linked from navigation" },
  { value: "unlinked", label: "Unlinked (direct link only)" },
];

const LISTING_LABELS: Record<string, string> = {
  OVERRIDE_LISTED: "Pinned by admin",
  OVERRIDE_UNLISTED: "Hidden by admin",
  POLICY_LOCKED: "Policy locked",
  UNIQUE_PAGE: "Has a full guide",
  SEARCH_SELECTED: "Chosen for search",
  RECENT_USE: "10+ uses in 30 days",
  LOW_USE: "Fewer than 10 uses in 30 days",
};

const SORTS: Array<{ value: Sort; label: string }> = [
  { value: "volume", label: "Search volume" },
  { value: "impressions", label: "Search Console impressions" },
  { value: "uses", label: "Uses (90 days)" },
  { value: "newest", label: "Newest" },
  { value: "name", label: "Name" },
];

const ACTION_LABELS: Record<SearchIndexingAction, string> = {
  index: "Index",
  keep_noindex: "Keep noindex",
  revert_noindex: "Revert to noindex",
};

function matchesFilter(row: SearchIndexingAdminRow, filter: Filter) {
  switch (filter) {
    case "new": return row.isNew;
    case "undecided": return !row.reviewedAt && row.status === "NOINDEX";
    case "volume": return row.volumeSort > 0;
    case "search": return row.gscImpressions > 0;
    case "pending": return row.status === "CONTENT_PENDING";
    case "indexed": return row.status === "INDEXED";
    case "live": return row.live;
    case "no-page": return !row.hasUniquePage;
    case "locked": return row.policyLocked;
    case "linked": return row.listed;
    case "unlinked": return !row.listed;
    default: return true;
  }
}

function compareRows(sort: Sort) {
  return (a: SearchIndexingAdminRow, b: SearchIndexingAdminRow) => {
    switch (sort) {
      case "volume": return b.volumeSort - a.volumeSort || b.gscImpressions - a.gscImpressions || a.name.localeCompare(b.name);
      case "impressions": return b.gscImpressions - a.gscImpressions || b.volumeSort - a.volumeSort || a.name.localeCompare(b.name);
      case "uses": return b.uses90 - a.uses90 || a.name.localeCompare(b.name);
      case "newest": return b.createdAt.localeCompare(a.createdAt);
      default: return a.name.localeCompare(b.name);
    }
  };
}

function date(value: string | null) {
  return value ? new Date(value).toISOString().slice(0, 10) : "";
}

function Stat({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: "brand" | "warn" }) {
  const toneClass = tone === "brand" ? "border-brand-500 bg-brand-50" : tone === "warn" ? "border-amber-300 bg-amber-50" : "border-border bg-white";
  return (
    <div className={`rounded-2xl border p-4 ${toneClass}`}>
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-ink">{label}</p>
      <p className="mt-1 font-display text-2xl font-bold text-ink">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-ink">{hint}</p> : null}
    </div>
  );
}

function StatusCell({ row }: { row: SearchIndexingAdminRow }) {
  if (row.policyLocked) {
    return <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200"><Lock className="h-3 w-3" />Policy locked</span>;
  }
  if (row.live) {
    return <span className="inline-flex rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">Live in search</span>;
  }
  if (row.status === "INDEXED") {
    return <span className="inline-flex rounded-full bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-700 ring-1 ring-amber-200">Index, no unique page</span>;
  }
  if (row.status === "CONTENT_PENDING") {
    return <span className="inline-flex rounded-full bg-sky-50 px-2 py-1 text-[11px] font-bold text-sky-700 ring-1 ring-sky-200">Waiting for content</span>;
  }
  return <span className="inline-flex rounded-full bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200">Noindex</span>;
}

function rowActions(row: SearchIndexingAdminRow): SearchIndexingAction[] {
  if (row.policyLocked) return [];
  if (row.status === "NOINDEX") return row.reviewedAt ? ["index"] : ["index", "keep_noindex"];
  if (row.status === "CONTENT_PENDING") return row.hasUniquePage ? ["index", "revert_noindex"] : ["revert_noindex"];
  return ["revert_noindex"];
}

function InlineField({
  value,
  placeholder,
  width,
  onSave,
}: {
  value: string;
  placeholder: string;
  width: string;
  onSave: (next: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  return (
    <input
      value={draft}
      placeholder={placeholder}
      disabled={saving}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") (event.target as HTMLInputElement).blur();
        if (event.key === "Escape") setDraft(value);
      }}
      onBlur={async () => {
        if (draft.trim() === value.trim()) return;
        setSaving(true);
        try {
          await onSave(draft.trim());
        } finally {
          setSaving(false);
        }
      }}
      className={`${width} rounded-lg border border-transparent bg-transparent px-2 py-1 text-xs text-ink hover:border-border focus:border-brand-400 focus:bg-white focus:outline-none disabled:opacity-60`}
    />
  );
}

export function SearchIndexingTable({ data }: { data: SearchIndexingAdminData }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>(data.summary.newUndecided > 0 ? "new" : "all");
  const [sort, setSort] = useState<Sort>("volume");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [importText, setImportText] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<KeywordImportResult | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.rows
      .filter((row) => matchesFilter(row, filter))
      .filter((row) => !needle || row.name.toLowerCase().includes(needle) || row.slug.includes(needle) || row.targetKeyword.includes(needle))
      .sort(compareRows(sort));
  }, [data.rows, filter, query, sort]);

  const allVisibleSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));

  async function decide(translatorIds: string[], action: SearchIndexingAction, confirmOverCap = false) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/seo/indexing/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ translatorIds, action, confirmOverCap }),
      });
      const body = await response.json();
      if (!response.ok || !body.ok) throw new Error(body?.error?.message || "Could not save the decision.");
      const result = body.result as DecisionResult;
      if (result.status === "NEEDS_CONFIRMATION") {
        const ok = window.confirm(
          `This would set ${result.wouldIndex} page(s) live in search. ${result.weeklyIndexed} already went live in the last 7 days, ` +
          `and the weekly limit is ${result.weeklyCap}. Adding many pages at once is what hurt the site before. Go over the limit anyway?`,
        );
        if (ok) await decide(translatorIds, action, true);
        return;
      }
      const locked = result.outcomes.filter((outcome) => outcome.error === "POLICY_LOCKED").length;
      const pending = result.outcomes.filter((outcome) => outcome.to === "CONTENT_PENDING").length;
      const live = result.outcomes.filter((outcome) => outcome.to === "INDEXED").length;
      const parts = [`${ACTION_LABELS[action]}: ${result.outcomes.length - locked} updated`];
      if (action === "index") parts.push(`${live} live in search within a minute`, `${pending} waiting for a unique page`);
      if (locked) parts.push(`${locked} skipped (policy locked)`);
      setMessage({ tone: "ok", text: parts.join(" · ") });
      setSelected(new Set());
      router.refresh();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Could not save the decision." });
    } finally {
      setBusy(false);
    }
  }

  async function saveKeyword(translatorId: string, patch: { targetKeyword?: string | null; keywordVolume?: string | null }) {
    const response = await fetch("/api/admin/seo/indexing/keyword", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ translatorId, ...patch }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) {
      setMessage({ tone: "error", text: body?.error?.message || "Could not save." });
      return;
    }
    router.refresh();
  }

  async function setListing(translatorIds: string[], override: "LISTED" | "UNLISTED" | null) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/seo/indexing/listing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ translatorIds, override }),
      });
      const body = await response.json();
      if (!response.ok || !body.ok) throw new Error(body?.error?.message || "Could not update linking.");
      setMessage({ tone: "ok", text: `Linking updated for ${body.updated} translator(s).` });
      setSelected(new Set());
      router.refresh();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Could not update linking." });
    } finally {
      setBusy(false);
    }
  }

  async function runImport(text: string, apply: boolean) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/seo/indexing/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, apply }),
      });
      const body = await response.json();
      if (!response.ok || !body.ok) throw new Error(body?.error?.message || "Could not read the file.");
      const result = body.result as KeywordImportResult;
      if (apply) {
        setImportPreview(null);
        setImportText(null);
        setMessage({ tone: "ok", text: `Imported search volume for ${result.changes.length} translator(s).` });
        router.refresh();
      } else {
        setImportText(text);
        setImportPreview(result);
      }
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Could not read the file." });
    } finally {
      setBusy(false);
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    const text = decodeKeywordPlannerBytes(new Uint8Array(await file.arrayBuffer()));
    if (fileInput.current) fileInput.current.value = "";
    await runImport(text, false);
  }

  const { summary } = data;
  const overCap = data.weeklyIndexed >= data.weeklyCap;

  return (
    <div className="space-y-5">
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Stat label="Live in search" value={summary.live} hint="Index + unique page" tone="brand" />
        <Stat label="Waiting for content" value={summary.pending} hint="Chosen, no unique page yet" />
        <Stat label="Noindex" value={summary.noindex} />
        <Stat label="Never decided" value={summary.undecided} hint={summary.newUndecided ? `${summary.newUndecided} created since launch` : undefined} />
        <Stat label="Linked from navigation" value={summary.listed} hint={`${summary.total - summary.listed} reachable by direct link only`} />
        <Stat
          label="Went live, last 7 days"
          value={`${data.weeklyIndexed} / ${data.weeklyCap}`}
          hint="Keep new pages slow"
          tone={overCap ? "warn" : undefined}
        />
      </section>

      <section className="rounded-2xl border border-border bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold">Keyword Planner volumes</h2>
            <p className="mt-1 max-w-2xl text-xs text-muted-ink">
              In Keyword Planner, use “Get search volume and forecasts”, paste the target keywords, then download the keyword stats.
              Upload the file here as is. Each keyword is matched to a translator by its target keyword or name. Nothing changes until you apply.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input ref={fileInput} type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" className="hidden" onChange={(event) => onFile(event.target.files?.[0])} />
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 text-sm font-bold text-white hover:bg-ink/90 disabled:opacity-60"
            >
              <Upload className="h-4 w-4" />Upload export
            </button>
            <button
              type="button"
              onClick={() => {
                const keywords = rows.filter((row) => !row.policyLocked).map((row) => row.targetKeyword).filter(Boolean);
                void navigator.clipboard.writeText(keywords.join("\n"));
                setMessage({ tone: "ok", text: `Copied ${keywords.length} target keywords for Keyword Planner.` });
              }}
              className="rounded-xl border border-border px-4 py-2 text-sm font-bold text-ink hover:border-brand-300"
            >
              Copy keywords in view
            </button>
          </div>
        </div>

        {importPreview ? (
          <div className="mt-4 rounded-xl border border-brand-200 bg-brand-50/50 p-3 text-sm">
            <p className="font-semibold">
              {importPreview.parsedKeywords} keywords in the file · {importPreview.changes.length} translators would change ·{" "}
              {importPreview.unchanged} already up to date · {importPreview.unmatchedKeywords.length} keywords matched no translator
            </p>
            {importPreview.changes.length ? (
              <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto text-xs">
                {importPreview.changes.map((change) => (
                  <li key={change.translatorId}>
                    <span className="font-semibold">{change.name}</span> ({change.keyword}): {change.from ?? "none"} → <span className="font-semibold">{change.to}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {importPreview.unmatchedKeywords.length ? (
              <p className="mt-2 text-xs text-muted-ink">
                Not matched: {importPreview.unmatchedKeywords.slice(0, 30).join(", ")}
                {importPreview.unmatchedKeywords.length > 30 ? ` and ${importPreview.unmatchedKeywords.length - 30} more` : ""}.
                Set a translator’s target keyword to match, then upload again.
              </p>
            ) : null}
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={busy || !importPreview.changes.length || !importText}
                onClick={() => importText && runImport(importText, true)}
                className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                Apply {importPreview.changes.length} change(s)
              </button>
              <button type="button" onClick={() => { setImportPreview(null); setImportText(null); }} className="rounded-xl border border-border px-4 py-2 text-xs font-bold">
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {message ? (
        <p className={`rounded-xl px-4 py-3 text-sm font-semibold ${message.tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"}`}>{message.text}</p>
      ) : null}

      <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-slate-50/70 p-3">
        <label className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-ink" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name, slug or keyword"
            className="w-64 rounded-xl border border-border bg-white py-2 pl-9 pr-3 text-sm focus:border-brand-400 focus:outline-none"
          />
        </label>
        <select value={filter} onChange={(event) => setFilter(event.target.value as Filter)} className="rounded-xl border border-border bg-white px-3 py-2 text-sm" aria-label="Filter">
          {FILTERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        <select value={sort} onChange={(event) => setSort(event.target.value as Sort)} className="rounded-xl border border-border bg-white px-3 py-2 text-sm" aria-label="Sort">
          {SORTS.map((item) => <option key={item.value} value={item.value}>Sort: {item.label}</option>)}
        </select>
        <span className="ml-auto text-xs text-muted-ink">{rows.length} shown</span>
      </section>

      {selected.size ? (
        <section className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-2xl border border-brand-300 bg-white p-3 shadow-sm">
          <span className="text-sm font-bold">{selected.size} selected</span>
          {(["index", "keep_noindex", "revert_noindex"] as const).map((action) => (
            <button
              key={action}
              type="button"
              disabled={busy}
              onClick={() => decide([...selected], action)}
              className={`rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-50 ${action === "index" ? "bg-brand-600 text-white hover:bg-brand-700" : "border border-border hover:border-brand-300"}`}
            >
              {ACTION_LABELS[action]}
            </button>
          ))}
          <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
          <button type="button" disabled={busy} onClick={() => setListing([...selected], "LISTED")} className="rounded-xl border border-border px-3 py-2 text-xs font-bold hover:border-brand-300 disabled:opacity-50">Pin linked</button>
          <button type="button" disabled={busy} onClick={() => setListing([...selected], "UNLISTED")} className="rounded-xl border border-border px-3 py-2 text-xs font-bold hover:border-brand-300 disabled:opacity-50">Unlink</button>
          <button type="button" disabled={busy} onClick={() => setListing([...selected], null)} className="rounded-xl border border-border px-3 py-2 text-xs font-bold hover:border-brand-300 disabled:opacity-50">Automatic linking</button>
          <button type="button" onClick={() => setSelected(new Set())} className="ml-auto text-xs font-semibold text-muted-ink hover:text-ink">Clear</button>
        </section>
      ) : null}

      <div className="overflow-x-auto rounded-2xl border border-border bg-white">
        <table className="w-full min-w-[1100px] text-left text-sm">
          <thead className="bg-slate-50 text-[11px] uppercase tracking-[0.08em] text-muted-ink">
            <tr>
              <th className="px-3 py-3">
                <input
                  type="checkbox"
                  aria-label="Select all shown"
                  checked={allVisibleSelected}
                  onChange={(event) => setSelected(event.target.checked ? new Set(rows.map((row) => row.id)) : new Set())}
                />
              </th>
              <th className="px-3 py-3">Translator</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-3 py-3">Unique page</th>
              <th className="px-3 py-3">Linked</th>
              <th className="px-3 py-3">Target keyword</th>
              <th className="px-3 py-3">Monthly searches</th>
              <th className="px-3 py-3 text-right" title={data.gscSince ? `Stored Search Console data since ${data.gscSince}` : "No stored Search Console data yet"}>
                Search Console (90d)
              </th>
              <th className="px-3 py-3 text-right">Uses (90d)</th>
              <th className="px-3 py-3">Last decision</th>
              <th className="px-3 py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-border align-top hover:bg-slate-50/60">
                <td className="px-3 py-3">
                  <input
                    type="checkbox"
                    aria-label={`Select ${row.name}`}
                    checked={selected.has(row.id)}
                    onChange={(event) => {
                      const next = new Set(selected);
                      if (event.target.checked) next.add(row.id);
                      else next.delete(row.id);
                      setSelected(next);
                    }}
                  />
                </td>
                <td className="max-w-[240px] px-3 py-3">
                  <a href={`/translators/${row.slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-ink hover:text-brand-700">
                    <span className="truncate">{row.name}</span><ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                  <span className="block truncate text-xs text-muted-ink">/{row.slug}</span>
                  {row.isNew ? <span className="mt-1 inline-flex rounded-full bg-accent-500 px-2 py-0.5 text-[10px] font-bold text-white">New, not decided</span> : null}
                </td>
                <td className="px-3 py-3"><StatusCell row={row} /></td>
                <td className="px-3 py-3 text-xs">{row.hasUniquePage ? <span className="font-semibold text-emerald-700">Published</span> : <span className="text-muted-ink">None</span>}</td>
                <td className="px-3 py-3 text-xs">
                  <span className={row.listed ? "font-semibold text-emerald-700" : "text-muted-ink"}>{row.listed ? "Linked" : "Direct link only"}</span>
                  <span className="block text-[11px] text-muted-ink">{row.listingReason ? LISTING_LABELS[row.listingReason] : ""}{row.listingOverride ? "" : ` · ${row.uses30} uses/30d`}</span>
                </td>
                <td className="px-3 py-3">
                  <InlineField
                    key={`kw-${row.id}-${row.targetKeyword}`}
                    value={row.targetKeyword}
                    placeholder="target keyword"
                    width="w-52"
                    onSave={(next) => saveKeyword(row.id, { targetKeyword: next || null })}
                  />
                </td>
                <td className="px-3 py-3">
                  <InlineField
                    key={`vol-${row.id}-${row.keywordVolume ?? ""}`}
                    value={row.keywordVolume ?? ""}
                    placeholder="e.g. 100-1K"
                    width="w-24"
                    onSave={(next) => saveKeyword(row.id, { keywordVolume: next || null })}
                  />
                </td>
                <td className="px-3 py-3 text-right text-xs">
                  <span className="font-semibold text-ink">{row.gscImpressions.toLocaleString()}</span> impr
                  <span className="block text-muted-ink">{row.gscClicks} clicks</span>
                </td>
                <td className="px-3 py-3 text-right text-xs font-semibold">{row.uses90.toLocaleString()}</td>
                <td className="px-3 py-3 text-xs text-muted-ink">
                  {row.decidedAt ? (
                    <span title={row.history.map((entry) => `${date(entry.at)} ${entry.from} → ${entry.to}${entry.by ? ` by ${entry.by}` : ""}`).join("\n")}>
                      {date(row.decidedAt)}{row.decidedBy ? <span className="block truncate">{row.decidedBy}</span> : null}
                    </span>
                  ) : row.reviewedAt ? `Reviewed ${date(row.reviewedAt)}` : "Never"}
                </td>
                <td className="px-3 py-3">
                  <div className="flex flex-wrap gap-1">
                    {rowActions(row).map((action) => (
                      <button
                        key={action}
                        type="button"
                        disabled={busy}
                        onClick={() => decide([row.id], action)}
                        className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold disabled:opacity-50 ${action === "index" ? "bg-brand-600 text-white hover:bg-brand-700" : "border border-border text-ink hover:border-brand-300"}`}
                      >
                        {ACTION_LABELS[action]}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length ? (
              <tr><td colSpan={11} className="px-3 py-10 text-center text-sm text-muted-ink">No translators match this view.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
