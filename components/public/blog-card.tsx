import Link from "next/link";
import { ArrowRight, Clock3 } from "lucide-react";

export interface BlogCardPost {
  slug: string;
  title: string;
  excerpt: string;
  publishedAt?: string | null;
  wordCount?: number;
}

const TONES = [
  {
    card: "bg-[#ffe079]",
    shadow: "hover:shadow-[6px_6px_0_#0f172a]",
    chip: "bg-white/70 text-ink",
  },
  {
    card: "bg-supporting-100",
    shadow: "hover:shadow-[6px_6px_0_#60c5f7]",
    chip: "bg-white/80 text-supporting-800",
  },
  {
    card: "bg-brand-50",
    shadow: "hover:shadow-[6px_6px_0_#14b8a6]",
    chip: "bg-white/80 text-brand-800",
  },
] as const;

export function readingMinutes(wordCount?: number) {
  return Math.max(1, Math.round((wordCount || 0) / 220));
}

export function formatBlogDate(value?: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(value));
}

/** A blog teaser as a colored sticker card; the whole card is the link. */
export function BlogCard({
  post,
  index = 0,
  headingLevel = "h3",
}: {
  post: BlogCardPost;
  index?: number;
  headingLevel?: "h2" | "h3";
}) {
  const tone = TONES[index % TONES.length];
  const Heading = headingLevel;
  return (
    <article
      className={`group sticker-border relative flex h-full flex-col rounded-[1.5rem] border-2 p-6 transition motion-safe:hover:-translate-y-1 ${tone.card} ${tone.shadow}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold tracking-[0.12em] uppercase">
        <span className={`rounded-full px-2.5 py-1 ${tone.chip}`}>Guide</span>
        {post.wordCount ? (
          <span className="text-ink/60 inline-flex items-center gap-1">
            <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
            {readingMinutes(post.wordCount)} min read
          </span>
        ) : null}
      </div>
      <Heading className="font-display text-ink mt-4 text-xl leading-snug font-bold sm:text-2xl">
        <Link
          href={`/blog/${post.slug}`}
          className="after:absolute after:inset-0 after:rounded-[1.5rem] focus-visible:outline-none"
        >
          {post.title}
        </Link>
      </Heading>
      <p className="text-ink/70 mt-3 line-clamp-3 flex-1 text-sm leading-6">
        {post.excerpt}
      </p>
      <div className="mt-5 flex items-center justify-between gap-3">
        {post.publishedAt ? (
          <time
            dateTime={post.publishedAt}
            className="text-ink/55 text-xs font-semibold"
          >
            {formatBlogDate(post.publishedAt)}
          </time>
        ) : (
          <span />
        )}
        <span className="bg-ink inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-extrabold text-white transition group-hover:gap-2.5">
          Read <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
    </article>
  );
}
