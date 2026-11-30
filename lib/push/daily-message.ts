import { isPolicyNoindex } from "@/lib/seo/index-policy";

export interface PushCandidate {
  slug: string;
  name: string;
  shortDescription: string;
  example: { originalText: string; transformedText: string } | null;
}

export interface DailyPushMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
}

const DAY_MS = 86_400_000;

function clip(value: string, max: number) {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * One translator per UTC day, rotating through the whole eligible set so the
 * same translator is not repeated until all others have had a turn. Policy
 * noindex translators are never promoted.
 */
export function pickDailyTranslator<T extends { slug: string }>(candidates: T[], now: Date): T | null {
  const eligible = candidates
    .filter((candidate) => !isPolicyNoindex(candidate.slug))
    .sort((a, b) => a.slug.localeCompare(b.slug));
  if (!eligible.length) return null;
  const dayNumber = Math.floor(now.getTime() / DAY_MS);
  return eligible[dayNumber % eligible.length];
}

export function buildDailyPushMessage(candidate: PushCandidate): DailyPushMessage {
  const body = candidate.example
    ? `“${clip(candidate.example.originalText, 45)}” → “${clip(candidate.example.transformedText, 70)}”`
    : clip(candidate.shortDescription, 120);
  return {
    title: `Today's twist: ${clip(candidate.name, 48)}`,
    body,
    url: `/translators/${candidate.slug}?utm_source=push&utm_medium=notification&utm_campaign=daily`,
    tag: "daily-twist",
  };
}
