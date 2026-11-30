"use client";

import { ArrowRight, Shuffle } from "lucide-react";

import { storeCarryText } from "@/lib/carry-text";
import { trackGrowthEvent } from "@/lib/analytics-events";

/** Bright, distinct tiles with a hard bottom edge, matching the brand's playful buttons. */
const TILE_TONES = [
  "bg-[#5eead4] shadow-[0_4px_0_#14b8a6]",
  "bg-[#fdba74] shadow-[0_4px_0_#f97316]",
  "bg-[#7dd3fc] shadow-[0_4px_0_#0ea5e9]",
  "bg-[#fde68a] shadow-[0_4px_0_#eab308]",
  "bg-[#fda4af] shadow-[0_4px_0_#f43f5e]",
  "bg-[#c4b5fd] shadow-[0_4px_0_#8b5cf6]",
];

/** Tiles are all translators, so the trailing word only makes long names wrap. */
export function tileLabel(name: string) {
  const short = name.replace(/\s+Translator$/i, "").trim();
  return short || name;
}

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
    <section
      aria-label="Try the same text in another style"
      className="bg-ink mt-5 overflow-hidden rounded-[1.75rem] p-4 shadow-[0_8px_0_rgba(15,23,42,0.18)] sm:p-6"
    >
      <h2 className="font-display text-2xl leading-tight font-bold text-white sm:text-3xl">Same text, new twist</h2>
      <p className="mt-1 text-sm text-white/70">Pick a style. Your text comes along and is translated right away.</p>

      <button
        type="button"
        onClick={surprise}
        className="bg-accent-500 hover:bg-accent-600 mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-5 text-base font-extrabold text-white shadow-[0_4px_0_#d9563b] active:translate-y-0.5 active:shadow-none"
      >
        <Shuffle className="h-5 w-5" aria-hidden="true" />
        Surprise me
      </button>

      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {choices.map((option, index) => (
          <a
            key={option.slug}
            href={`/translators/${option.slug}`}
            onClick={() => go(option.slug, "chip")}
            className={`text-ink flex min-h-14 items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-[0.95rem] leading-tight font-extrabold active:translate-y-0.5 active:shadow-none ${TILE_TONES[index % TILE_TONES.length]}`}
          >
            <span className="min-w-0">{tileLabel(option.name)}</span>
            <ArrowRight className="h-4 w-4 shrink-0 opacity-70" aria-hidden="true" />
          </a>
        ))}
      </div>
    </section>
  );
}
