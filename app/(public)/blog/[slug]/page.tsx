import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Clock3 } from "lucide-react";
import { notFound } from "next/navigation";

import { BlogBlocks } from "@/components/blog/blog-blocks";
import { BlogCard, readingMinutes } from "@/components/public/blog-card";
import { Breadcrumbs } from "@/components/public/breadcrumbs";
import { FaqAccordion } from "@/components/public/faq-accordion";
import { Footer } from "@/components/sections/footer";
import { Navbar } from "@/components/sections/navbar";
import { getBlogArticle } from "@/lib/blog/data";
import { blogTableOfContents } from "@/lib/blog/headings";
import { BLOG_AUTHOR_NAME } from "@/lib/blog/types";
import { getAppBaseUrl } from "@/lib/env";
import { getAppSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ slug: string }>;
}

function formatDate(value: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(value));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const article = await getBlogArticle(slug).catch(() => null);
  if (!article)
    return {
      title: "Article not found",
      robots: { index: false, follow: false },
    };
  const { post } = article;
  const url = new URL(`/blog/${post.slug}`, getAppBaseUrl()).toString();
  const image = new URL(
    `/blog/${post.slug}/opengraph-image`,
    getAppBaseUrl(),
  ).toString();
  return {
    title: post.seoTitle,
    description: post.seoDescription,
    alternates: { canonical: url },
    authors: [{ name: BLOG_AUTHOR_NAME }],
    openGraph: {
      title: post.seoTitle,
      description: post.seoDescription,
      type: "article",
      url,
      publishedTime: post.publishedAt || undefined,
      modifiedTime: post.updatedAt,
      authors: [BLOG_AUTHOR_NAME],
      images: [{ url: image, width: 1200, height: 630, alt: post.title }],
    },
    twitter: {
      card: "summary_large_image",
      title: post.seoTitle,
      description: post.seoDescription,
      images: [image],
    },
  };
}

export default async function BlogArticlePage({ params }: Props) {
  const { slug } = await params;
  const [article, settings] = await Promise.all([
    getBlogArticle(slug).catch(() => null),
    getAppSettings(),
  ]);
  if (!article) notFound();
  const { post, translators, related } = article;
  const base = getAppBaseUrl().toString().replace(/\/$/, "");
  const url = `${base}/blog/${post.slug}`;
  const toc = blogTableOfContents(post.blocks);
  const primary =
    translators.find((item) => item.slug === post.translatorSlug) ||
    translators[0];

  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: post.title,
      description: post.seoDescription,
      datePublished: post.publishedAt,
      dateModified: post.updatedAt,
      mainEntityOfPage: url,
      image: `${url}/opengraph-image`,
      wordCount: post.wordCount,
      author: {
        "@type": "Organization",
        name: BLOG_AUTHOR_NAME,
        url: `${base}/about`,
      },
      publisher: {
        "@type": "Organization",
        name: settings.platformName || "SayTwist",
        url: base,
      },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: base },
        {
          "@type": "ListItem",
          position: 2,
          name: "Blog",
          item: `${base}/blog`,
        },
        { "@type": "ListItem", position: 3, name: post.title, item: url },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: post.faq.map((item) => ({
        "@type": "Question",
        name: item.question,
        acceptedAnswer: { "@type": "Answer", text: item.answer },
      })),
    },
  ];

  return (
    <div className="bg-page min-h-screen">
      <Navbar
        logoUrl={settings.logoUrl}
        logoDesktopHeight={settings.logoDesktopHeight}
        logoMobileHeight={settings.logoMobileHeight}
      />
      <main id="main-content">
        {/* JSON.stringify output is escaped for </script> so model text cannot break out. */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
          }}
        />
        <article>
          <header className="relative overflow-hidden">
            <div className="mx-auto max-w-3xl px-4 pt-10 pb-10 sm:px-6 sm:pt-14">
              <Breadcrumbs
                align="start"
                items={[
                  { label: "Home", href: "/" },
                  { label: "Blog", href: "/blog" },
                  { label: post.title },
                ]}
              />
              <div className="mt-6 flex flex-wrap items-center gap-2 text-xs font-extrabold tracking-[0.12em] uppercase">
                <span className="sticker-border text-ink rounded-full border-2 bg-[#ffe079] px-3 py-1">
                  Guide
                </span>
                <span className="text-muted-ink inline-flex items-center gap-1">
                  <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
                  {readingMinutes(post.wordCount)} min read
                </span>
              </div>
              <h1 className="font-display text-ink mt-4 text-[clamp(2.1rem,5.5vw,3.6rem)] leading-[1.05] font-bold tracking-[-0.03em] text-balance">
                {post.title}
              </h1>
              <p className="text-muted-ink mt-5 text-lg leading-8 sm:text-xl">
                {post.excerpt}
              </p>
              <div className="text-muted-ink mt-6 flex flex-wrap items-center gap-3 text-sm">
                <span
                  className="font-display sticker-border bg-brand-400 text-ink flex h-9 w-9 items-center justify-center rounded-full border-2 font-bold"
                  aria-hidden="true"
                >
                  S
                </span>
                <span>
                  By{" "}
                  <Link
                    href="/about"
                    className="text-ink hover:text-brand-700 font-semibold"
                  >
                    {BLOG_AUTHOR_NAME}
                  </Link>
                  {" · "}
                  <time dateTime={post.publishedAt || undefined}>
                    {formatDate(post.publishedAt)}
                  </time>
                  {post.updatedAt.slice(0, 10) !==
                  (post.publishedAt || "").slice(0, 10) ? (
                    <>
                      {" · Updated "}
                      <time dateTime={post.updatedAt}>
                        {formatDate(post.updatedAt)}
                      </time>
                    </>
                  ) : null}
                </span>
              </div>
            </div>
            <div
              aria-hidden="true"
              className="h-3 w-full bg-[linear-gradient(90deg,#14b8a6_0_32%,#60c5f7_32%_58%,#ffc145_58%_77%,#ff7a59_77%)]"
            />
          </header>

          <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
            {toc.length > 2 ? (
              <nav
                aria-label="In this article"
                className="sticker-border mb-10 rounded-[1.5rem] border-2 bg-white p-6 shadow-[5px_5px_0_#14b8a6]"
              >
                <p className="section-kicker">In this article</p>
                <ol className="text-ink marker:text-brand-600 mt-3 list-decimal space-y-2 pl-5 text-sm font-semibold">
                  {toc.map((item) => (
                    <li key={item.id}>
                      <a
                        href={`#${item.id}`}
                        className="hover:text-brand-700 underline-offset-4 hover:underline"
                      >
                        {item.text}
                      </a>
                    </li>
                  ))}
                </ol>
              </nav>
            ) : null}

            <BlogBlocks blocks={post.blocks} translators={translators} />

            <section aria-labelledby="faq-heading" className="mt-16">
              <h2
                id="faq-heading"
                className="font-display text-ink text-3xl font-bold"
              >
                Frequently asked questions
              </h2>
              <div className="mt-6">
                <FaqAccordion items={post.faq} />
              </div>
            </section>

            {primary ? (
              <aside className="sticker-border mt-16 rounded-[1.75rem] border-2 bg-[#ffe079] p-7 shadow-[6px_6px_0_#ff7a59] sm:p-9">
                <p className="text-accent-700 text-xs font-extrabold tracking-widest uppercase">
                  Try it now
                </p>
                <p className="font-display text-ink mt-1 text-2xl font-bold">
                  Try the {primary.name}
                </p>
                <p className="text-ink/70 mt-2">{primary.shortDescription}</p>
                <Link
                  href={`/translators/${primary.slug}`}
                  className="bg-ink mt-5 inline-flex min-h-11 items-center gap-2 rounded-full px-5 py-2 text-sm font-extrabold text-white transition hover:gap-3"
                >
                  Open the translator{" "}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </aside>
            ) : null}

            <p className="text-muted-ink mt-10 text-xs leading-6">
              This guide is written by the {BLOG_AUTHOR_NAME} with AI assistance
              and edited against our quality checklist. Examples are
              illustrative; always review text before using it somewhere
              important.
            </p>
          </div>
        </article>

        {related.length ? (
          <section className="bg-muted-surface sticker-border border-t-2">
            <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <h2 className="font-display text-ink text-2xl font-bold sm:text-3xl">
                  Keep reading
                </h2>
                <Link
                  href="/blog"
                  className="text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 text-sm font-bold"
                >
                  All guides{" "}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
              <ul className="mt-6 grid gap-6 md:grid-cols-3">
                {related.map((item, index) => (
                  <li key={item.slug}>
                    <BlogCard post={item} index={index} />
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : null}
      </main>
      <Footer platformName={settings.platformName} />
    </div>
  );
}
