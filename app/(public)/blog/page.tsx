import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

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
    twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
    // An empty blog must not be indexed as a thin page.
    robots: { index: hasPosts, follow: true },
  };
}

function formatDate(value: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(value));
}

export default async function BlogIndexPage() {
  const [posts, settings] = await Promise.all([getBlogIndex().catch(() => []), getAppSettings()]);
  return (
    <div className="min-h-screen bg-page">
      <Navbar logoUrl={settings.logoUrl} logoDesktopHeight={settings.logoDesktopHeight} logoMobileHeight={settings.logoMobileHeight} />
      <main id="main-content">
        <header className="border-b border-dashed border-border">
          <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
            <Breadcrumbs align="start" items={[{ label: "Home", href: "/" }, { label: "Blog" }]} />
            <h1 className="font-display mt-6 text-4xl font-bold tracking-tight text-ink sm:text-5xl">The SayTwist Blog</h1>
            <p className="mt-4 max-w-2xl text-lg leading-8 text-muted-ink">{DESCRIPTION}</p>
          </div>
        </header>
        <section className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
          {posts.length ? (
            <ul className="space-y-8">
              {posts.map((post) => (
                <li key={post.slug} className="border-b border-dashed border-border pb-8">
                  <article>
                    <p className="text-sm font-semibold text-muted-ink">
                      <time dateTime={post.publishedAt || undefined}>{formatDate(post.publishedAt)}</time>
                    </p>
                    <h2 className="font-display mt-2 text-2xl font-bold leading-tight text-ink sm:text-3xl">
                      <Link href={`/blog/${post.slug}`} className="transition hover:text-brand-700">
                        {post.title}
                      </Link>
                    </h2>
                    <p className="mt-3 text-base leading-7 text-muted-ink">{post.excerpt}</p>
                    <Link href={`/blog/${post.slug}`} className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-brand-700 hover:text-brand-800">
                      Read the guide <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </article>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-ink">New guides are on the way. In the meantime, browse all SayTwist translators.</p>
          )}
        </section>
      </main>
      <Footer platformName={settings.platformName} />
    </div>
  );
}
