import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BookOpen, Clock3 } from "lucide-react";

import {
  BlogCard,
  formatBlogDate,
  readingMinutes,
} from "@/components/public/blog-card";
import { Breadcrumbs } from "@/components/public/breadcrumbs";
import { Footer } from "@/components/sections/footer";
import { Navbar } from "@/components/sections/navbar";
import { getBlogIndex } from "@/lib/blog/data";
import { getAppBaseUrl } from "@/lib/env";
import { getAppSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const TITLE = "SayTwist Blog: Writing Styles, Slang and Phrase Guides";
const DESCRIPTION =
  "Practical guides, examples and phrase lists for rewriting your words in any style, from Shakespearean English to Gen Z slang.";

export async function generateMetadata(): Promise<Metadata> {
  const hasPosts = (await getBlogIndex().catch(() => [])).length > 0;
  const url = new URL("/blog", getAppBaseUrl()).toString();
  return {
    title: TITLE,
    description: DESCRIPTION,
    alternates: { canonical: url },
    openGraph: { title: TITLE, description: DESCRIPTION, type: "website", url },
    twitter: {
      card: "summary_large_image",
      title: TITLE,
      description: DESCRIPTION,
    },
    // An empty blog must not be indexed as a thin page.
    robots: { index: hasPosts, follow: true },
  };
}

export default async function BlogIndexPage() {
  const [posts, settings] = await Promise.all([
    getBlogIndex().catch(() => []),
    getAppSettings(),
  ]);
  const [featured, ...rest] = posts;
  return (
    <div className="bg-page min-h-screen">
      <Navbar
        logoUrl={settings.logoUrl}
        logoDesktopHeight={settings.logoDesktopHeight}
        logoMobileHeight={settings.logoMobileHeight}
      />
      <main id="main-content">
        <header className="relative overflow-hidden">
          <div className="mx-auto grid max-w-7xl gap-8 px-4 pt-10 pb-12 sm:px-6 sm:pt-14 lg:grid-cols-[1.3fr_0.7fr] lg:items-center lg:px-8">
            <div className="motion-rise">
              <Breadcrumbs
                align="start"
                items={[{ label: "Home", href: "/" }, { label: "Blog" }]}
              />
              <p className="section-kicker mt-6">
                Guides · examples · phrase lists
              </p>
              <h1 className="font-display text-ink mt-2 text-[clamp(2.4rem,7vw,4.5rem)] leading-[0.98] font-bold tracking-[-0.035em]">
                The SayTwist Blog
              </h1>
              <p className="text-muted-ink mt-4 max-w-2xl text-lg leading-8">
                {DESCRIPTION}
              </p>
              {posts.length ? (
                <p className="sticker-border text-ink mt-5 inline-flex items-center gap-2 rounded-full border-2 bg-white px-4 py-1.5 text-sm font-bold">
                  <BookOpen
                    className="text-brand-600 h-4 w-4"
                    aria-hidden="true"
                  />
                  {posts.length} {posts.length === 1 ? "guide" : "guides"} so
                  far
                </p>
              ) : null}
            </div>
            <div aria-hidden="true" className="relative hidden h-56 lg:block">
              <div className="twist-ribbon top-20 left-2 w-[22rem] rotate-[18deg]" />
              <div className="sticker-border absolute top-2 left-6 rotate-[-4deg] rounded-[1.4rem] border-2 bg-white px-5 py-4 shadow-[6px_6px_0_#0f172a]">
                <p className="text-brand-700 text-xs font-extrabold tracking-widest uppercase">
                  Learn
                </p>
                <p className="font-display text-ink mt-1 text-lg font-bold">
                  “Why does it sound like that?”
                </p>
              </div>
              <div className="absolute right-2 bottom-2 rotate-[3deg] rounded-[1.4rem] bg-[#ffe079] px-5 py-4 shadow-[6px_6px_0_#ff7a59]">
                <p className="text-accent-700 text-xs font-extrabold tracking-widest uppercase">
                  Try
                </p>
                <p className="font-display text-ink mt-1 text-lg font-bold">
                  “Now twist it yourself.”
                </p>
              </div>
            </div>
          </div>
        </header>

        <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
          {featured ? (
            <article className="group sticker-border bg-brand-500 relative grid overflow-hidden rounded-[2rem] border-2 text-white shadow-[8px_8px_0_#0f172a] transition motion-safe:hover:-translate-y-1 md:grid-cols-[1.4fr_0.6fr]">
              <div className="p-7 sm:p-10">
                <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold tracking-[0.12em] uppercase">
                  <span className="text-ink rounded-full bg-white px-2.5 py-1">
                    Latest guide
                  </span>
                  <span className="inline-flex items-center gap-1 text-white/80">
                    <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
                    {readingMinutes(featured.wordCount)} min read
                  </span>
                  {featured.publishedAt ? (
                    <time
                      dateTime={featured.publishedAt}
                      className="text-white/80"
                    >
                      · {formatBlogDate(featured.publishedAt)}
                    </time>
                  ) : null}
                </div>
                <h2 className="font-display mt-4 text-3xl leading-tight font-bold sm:text-4xl">
                  <Link
                    href={`/blog/${featured.slug}`}
                    className="after:absolute after:inset-0 focus-visible:outline-none"
                  >
                    {featured.title}
                  </Link>
                </h2>
                <p className="mt-4 max-w-2xl text-base leading-7 text-white/85">
                  {featured.excerpt}
                </p>
                <span className="text-ink mt-6 inline-flex h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-extrabold transition group-hover:gap-3">
                  Read the guide{" "}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <div aria-hidden="true" className="relative hidden md:block">
                <div className="absolute inset-y-0 right-0 w-full bg-[linear-gradient(160deg,#14b8a6_0_30%,#60c5f7_30%_55%,#ffc145_55%_76%,#ff7a59_76%)] opacity-90" />
                <BookOpen className="absolute top-1/2 left-1/2 h-20 w-20 -translate-x-1/2 -translate-y-1/2 text-white drop-shadow" />
              </div>
            </article>
          ) : null}

          {rest.length ? (
            <>
              <h2 className="font-display text-ink mt-16 text-2xl font-bold sm:text-3xl">
                More guides
              </h2>
              <ul className="mt-6 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {rest.map((post, index) => (
                  <li key={post.slug}>
                    <BlogCard post={post} index={index} />
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          {!posts.length ? (
            <p className="text-muted-ink border-border rounded-2xl border-2 border-dashed bg-white p-8 text-center">
              New guides are on the way. In the meantime,{" "}
              <Link
                href="/translators"
                className="text-brand-700 hover:text-brand-800 font-bold"
              >
                browse all SayTwist translators
              </Link>
              .
            </p>
          ) : null}

          <aside className="sticker-border mt-16 flex flex-col items-start justify-between gap-5 rounded-[1.75rem] border-2 bg-[#ffe079] p-7 shadow-[6px_6px_0_#ff7a59] sm:flex-row sm:items-center sm:p-9">
            <div>
              <p className="font-display text-ink text-2xl font-bold">
                Ready to twist your own words?
              </p>
              <p className="text-ink/70 mt-1">
                Pick a style and rewrite any message in seconds. Free, no
                account needed.
              </p>
            </div>
            <Link
              href="/translators"
              className="bg-ink inline-flex h-12 shrink-0 items-center gap-2 rounded-full px-6 text-sm font-extrabold text-white transition hover:gap-3"
            >
              Browse translators{" "}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </aside>
        </section>
      </main>
      <Footer platformName={settings.platformName} />
    </div>
  );
}
