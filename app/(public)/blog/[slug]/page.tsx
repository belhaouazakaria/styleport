import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { notFound } from "next/navigation";

import { BlogBlocks } from "@/components/blog/blog-blocks";
import { Breadcrumbs } from "@/components/public/breadcrumbs";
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
  return new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(value));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const article = await getBlogArticle(slug).catch(() => null);
  if (!article) return { title: "Article not found", robots: { index: false, follow: false } };
  const { post } = article;
  const url = new URL(`/blog/${post.slug}`, getAppBaseUrl()).toString();
  const image = new URL(`/blog/${post.slug}/opengraph-image`, getAppBaseUrl()).toString();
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
    twitter: { card: "summary_large_image", title: post.seoTitle, description: post.seoDescription, images: [image] },
  };
}

export default async function BlogArticlePage({ params }: Props) {
  const { slug } = await params;
  const [article, settings] = await Promise.all([getBlogArticle(slug).catch(() => null), getAppSettings()]);
  if (!article) notFound();
  const { post, translators, related } = article;
  const base = getAppBaseUrl().toString().replace(/\/$/, "");
  const url = `${base}/blog/${post.slug}`;
  const toc = blogTableOfContents(post.blocks);
  const primary = translators.find((item) => item.slug === post.translatorSlug) || translators[0];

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
      author: { "@type": "Organization", name: BLOG_AUTHOR_NAME, url: `${base}/about` },
      publisher: { "@type": "Organization", name: settings.platformName || "SayTwist", url: base },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: base },
        { "@type": "ListItem", position: 2, name: "Blog", item: `${base}/blog` },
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
    <div className="min-h-screen bg-page">
      <Navbar logoUrl={settings.logoUrl} logoDesktopHeight={settings.logoDesktopHeight} logoMobileHeight={settings.logoMobileHeight} />
      <main id="main-content">
        {/* JSON.stringify output is escaped for </script> so model text cannot break out. */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
        <article>
          <header className="border-b border-dashed border-border">
            <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
              <Breadcrumbs align="start" items={[{ label: "Home", href: "/" }, { label: "Blog", href: "/blog" }, { label: post.title }]} />
              <h1 className="font-display mt-6 text-4xl font-bold leading-tight tracking-tight text-ink sm:text-5xl">{post.title}</h1>
              <p className="mt-4 text-lg leading-8 text-muted-ink">{post.excerpt}</p>
              <p className="mt-5 text-sm text-muted-ink">
                By <Link href="/about" className="font-semibold text-ink hover:text-brand-700">{BLOG_AUTHOR_NAME}</Link>
                {" · "}
                <time dateTime={post.publishedAt || undefined}>{formatDate(post.publishedAt)}</time>
                {post.updatedAt.slice(0, 10) !== (post.publishedAt || "").slice(0, 10) ? (
                  <>
                    {" · Updated "}
                    <time dateTime={post.updatedAt}>{formatDate(post.updatedAt)}</time>
                  </>
                ) : null}
              </p>
            </div>
          </header>

          <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
            {toc.length > 2 ? (
              <nav aria-label="In this article" className="mb-10 rounded-2xl border border-border bg-white p-5">
                <p className="section-kicker">In this article</p>
                <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm font-semibold text-brand-700">
                  {toc.map((item) => (
                    <li key={item.id}>
                      <a href={`#${item.id}`} className="hover:text-brand-800">{item.text}</a>
                    </li>
                  ))}
                </ol>
              </nav>
            ) : null}

            <BlogBlocks blocks={post.blocks} translators={translators} />

            <section aria-labelledby="faq-heading" className="mt-14 border-t border-dashed border-border pt-10">
              <h2 id="faq-heading" className="font-display text-3xl font-bold text-ink">Frequently asked questions</h2>
              <dl className="mt-6 space-y-6">
                {post.faq.map((item) => (
                  <div key={item.question}>
                    <dt className="font-display text-lg font-bold text-ink">{item.question}</dt>
                    <dd className="mt-2 leading-8 text-muted-ink">{item.answer}</dd>
                  </div>
                ))}
              </dl>
            </section>

            {primary ? (
              <aside className="mt-14 rounded-3xl bg-ink p-6 text-white sm:p-8">
                <p className="font-display text-2xl font-bold">Try the {primary.name}</p>
                <p className="mt-2 text-white/80">{primary.shortDescription}</p>
                <Link
                  href={`/translators/${primary.slug}`}
                  className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-brand-400 px-5 py-2 text-sm font-bold text-ink transition hover:bg-brand-300"
                >
                  Open the translator <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </aside>
            ) : null}

            <p className="mt-10 text-xs leading-6 text-muted-ink">
              This guide is written by the {BLOG_AUTHOR_NAME} with AI assistance and edited against our quality checklist. Examples are illustrative; always
              review text before using it somewhere important.
            </p>
          </div>
        </article>

        {related.length ? (
          <section className="border-t border-dashed border-border">
            <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
              <h2 className="font-display text-2xl font-bold text-ink">Keep reading</h2>
              <ul className="mt-5 space-y-4">
                {related.map((item) => (
                  <li key={item.slug}>
                    <Link href={`/blog/${item.slug}`} className="font-display text-lg font-bold text-ink hover:text-brand-700">{item.title}</Link>
                    <p className="mt-1 text-sm leading-6 text-muted-ink">{item.excerpt}</p>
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
