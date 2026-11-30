"use client";

import { Shuffle } from "lucide-react";

import { storeCarryText } from "@/lib/carry-text";
import { trackGrowthEvent } from "@/lib/analytics-events";

export interface NextStyleOption {
  slug: string;
  name: string;
}

interface NextStylesProps {
  options: NextStyleOption[];
  /** The text the visitor just translated; carried to the next page. */
  sourceText: string;
  currentSlug: string;
}

/**
 * One-tap "same text, another style" row shown under a finished translation.
 * Each chip is a normal link (a real page load with its own ad requests); the
 * text travels through sessionStorage and the next page translates it at once.
 */
export function NextStyles({ options, sourceText, currentSlug }: NextStylesProps) {
  const choices = options.filter((option) => option.slug !== currentSlug).slice(0, 6);
  if (!choices.length || !sourceText.trim()) return null;

  function go(slug: string, kind: "chip" | "surprise") {
    storeCarryText(sourceText);
    trackGrowthEvent("next_style_click", { target_slug: slug, kind });
  }

  function surprise() {
    const pick = choices[Math.floor(Math.random() * choices.length)];
    go(pick.slug, "surprise");
    window.location.href = `/translators/${pick.slug}`;
  }

  return (
    <div className="mt-5 rounded-[1.5rem] border border-brand-200 bg-white/80 p-4 sm:p-5" aria-label="Try the same text in another style">
      <p className="font-display text-ink text-lg font-bold">Same text, new twist</p>
      <p className="text-muted-ink mt-0.5 text-sm">Tap a style. Your text comes along.</p>
      <div className="-mx-4 mt-3 flex snap-x gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
        <button
          type="button"
          onClick={surprise}
          className="bg-accent-500 inline-flex min-h-11 shrink-0 snap-start items-center gap-2 rounded-full px-4 text-sm font-extrabold text-white shadow-[0_3px_0_#d9563b] active:translate-y-0.5 active:shadow-none"
        >
          <Shuffle className="h-4 w-4" aria-hidden="true" />
          Surprise me
        </button>
        {choices.map((option) => (
          <a
            key={option.slug}
            href={`/translators/${option.slug}`}
            onClick={() => go(option.slug, "chip")}
            className="border-brand-200 text-ink hover:bg-brand-50 inline-flex min-h-11 shrink-0 snap-start items-center rounded-full border bg-white px-4 text-sm font-bold whitespace-nowrap"
          >
            {option.name}
          </a>
        ))}
      </div>
    </div>
  );
}
