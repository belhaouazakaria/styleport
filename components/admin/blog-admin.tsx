"use client";

import { useState, useTransition } from "react";

import {
  createBlogPostAction,
  markBlogIndexingRequestedAction,
  setBlogStatusAction,
  skipBlogTopicAction,
  type BlogActionResult,
} from "@/lib/actions/blog-actions";

const INTENTS = ["explainer", "how-to", "examples", "phrases", "use-cases", "comparison", "history"] as const;

export function BlogCreateForm({ translators }: { translators: Array<{ slug: string; name: string }> }) {
  const [keyword, setKeyword] = useState("");
  const [notes, setNotes] = useState("");
  const [translatorSlug, setTranslatorSlug] = useState("");
  const [intent, setIntent] = useState<(typeof INTENTS)[number]>("explainer");
  const [publish, setPublish] = useState(true);
  const [result, setResult] = useState<BlogActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className="space-y-4 rounded-2xl border border-border bg-white p-5"
      onSubmit={(event) => {
        event.preventDefault();
        setResult(null);
        startTransition(async () => {
          const outcome = await createBlogPostAction({ keyword, notes, translatorSlug, intent, publish });
          setResult(outcome);
          if (outcome.ok) {
            setKeyword("");
            setNotes("");
          }
        });
      }}
    >
      <div>
        <label className="block text-sm font-bold text-ink" htmlFor="blog-keyword">Title, keyword or idea</label>
        <input id="blog-keyword" value={keyword} onChange={(e) => setKeyword(e.target.value)} maxLength={140} required
          placeholder="e.g. how to talk like Shakespeare in a text message"
          className="mt-1 h-11 w-full rounded-xl border border-border px-3 text-sm" />
      </div>
      <div>
        <label className="block text-sm font-bold text-ink" htmlFor="blog-notes">Angle or notes (optional)</label>
        <textarea id="blog-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={600} rows={3}
          placeholder="Anything the AI should cover or avoid"
          className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-bold text-ink" htmlFor="blog-translator">Translator to promote</label>
          <select id="blog-translator" value={translatorSlug} onChange={(e) => setTranslatorSlug(e.target.value)} className="mt-1 h-11 w-full rounded-xl border border-border px-3 text-sm">
            <option value="">Let the AI choose</option>
            {translators.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-sm font-bold text-ink" htmlFor="blog-intent">Format</label>
          <select id="blog-intent" value={intent} onChange={(e) => setIntent(e.target.value as (typeof INTENTS)[number])} className="mt-1 h-11 w-full rounded-xl border border-border px-3 text-sm">
            {INTENTS.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm font-semibold text-ink">
        <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} />
        Publish immediately (otherwise save as a draft to review)
      </label>
      <button type="submit" disabled={pending} className="inline-flex h-11 items-center rounded-full bg-brand-500 px-6 text-sm font-bold text-white disabled:opacity-60">
        {pending ? "Writing the article… this takes about a minute" : "Generate with AI"}
      </button>
      {result ? (
        <p role="status" className={`text-sm font-semibold ${result.ok ? "text-green-700" : "text-red-700"}`}>
          {result.message}{" "}
          {result.url ? <a href={result.url} target="_blank" rel="noreferrer" className="underline">Open</a> : null}
        </p>
      ) : null}
    </form>
  );
}

export function BlogRowActions({ slug, status, needsIndexing }: { slug: string; status: string; needsIndexing: boolean }) {
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const run = (task: () => Promise<BlogActionResult>) =>
    startTransition(async () => {
      setMessage((await task()).message);
    });
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
      {needsIndexing ? (
        <button disabled={pending} onClick={() => run(() => markBlogIndexingRequestedAction(slug))} className="rounded-full bg-amber-100 px-3 py-1 text-amber-900">
          Mark indexing requested
        </button>
      ) : null}
      {status !== "PUBLISHED" ? (
        <button disabled={pending} onClick={() => run(() => setBlogStatusAction(slug, "PUBLISHED"))} className="rounded-full bg-green-100 px-3 py-1 text-green-900">Publish</button>
      ) : (
        <button disabled={pending} onClick={() => run(() => setBlogStatusAction(slug, "DRAFT"))} className="rounded-full bg-slate-100 px-3 py-1 text-slate-800">Unpublish</button>
      )}
      {status !== "ARCHIVED" ? (
        <button disabled={pending} onClick={() => run(() => setBlogStatusAction(slug, "ARCHIVED"))} className="rounded-full bg-slate-100 px-3 py-1 text-slate-800">Archive</button>
      ) : null}
      {message ? <span className="text-muted-ink">{message}</span> : null}
    </div>
  );
}

export function SkipTopicButton({ id }: { id: string }) {
  const [pending, startTransition] = useTransition();
  return (
    <button disabled={pending} onClick={() => startTransition(async () => void (await skipBlogTopicAction(id)))} className="text-xs font-bold text-red-700 underline disabled:opacity-60">
      Skip
    </button>
  );
}
