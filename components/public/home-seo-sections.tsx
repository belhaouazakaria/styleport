import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { JsonLdScript } from "@/components/seo/json-ld";

export interface HomePopularTranslator {
  slug: string;
  name: string;
  shortDescription: string;
}

export interface HomeBlogTeaser {
  slug: string;
  title: string;
  excerpt: string;
}

export const HOME_FAQ: Array<{ question: string; answer: string }> = [
  {
    question: "What is SayTwist?",
    answer:
      "SayTwist is a free collection of AI text translators. Instead of switching languages, each translator rewrites your words in a different style, tone or voice, such as Shakespearean English, Gen Z slang, a polite email tone or emoji.",
  },
  {
    question: "How do I rewrite text in a different style?",
    answer:
      "Pick a translator, paste or type your text and press the button. The result appears in seconds, and you can copy it, try again or switch to another style to compare.",
  },
  {
    question: "Is SayTwist free to use?",
    answer: "Yes. You can use the translators without creating an account. We show ads to keep the site free.",
  },
  {
    question: "Are the results always accurate?",
    answer:
      "SayTwist is built for creative and stylistic rewriting. Results are AI generated, so review them before using them somewhere important. For real language translation, especially for legal, medical or official use, ask a qualified human translator.",
  },
  {
    question: "Can I request a new translator?",
    answer: "Yes. Use the create translator page to suggest a style or voice you would like to see, and we review requests regularly.",
  },
];

export function HomeSeoSections({ popular, posts }: { popular: HomePopularTranslator[]; posts: HomeBlogTeaser[] }) {
  return (
    <>
      <JsonLdScript
        data={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: HOME_FAQ.map((item) => ({
            "@type": "Question",
            name: item.question,
            acceptedAnswer: { "@type": "Answer", text: item.answer },
          })),
        }}
      />

      <section id="how-it-works" className="mx-auto mt-16 w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <p className="section-kicker">Simple by design</p>
        <h2 className="font-display text-ink mt-1 text-3xl font-bold tracking-tight sm:text-4xl">How SayTwist works</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {[
            ["Pick a style", "Browse translators for tones, eras, slang, characters and formats, from Shakespearean English to emoji."],
            ["Add your text", "Type or paste a message, caption, email or idea. Short and long text both work."],
            ["Copy your twist", "Get a rewritten version in seconds, then copy it, regenerate it or try a different voice."],
          ].map(([title, body], index) => (
            <li key={title} className="rounded-2xl border border-border bg-white p-5">
              <span className="text-brand-700 text-sm font-extrabold">Step {index + 1}</span>
              <h3 className="font-display text-ink mt-1 text-xl font-bold">{title}</h3>
              <p className="text-muted-ink mt-2 text-sm leading-7">{body}</p>
            </li>
          ))}
        </ol>
      </section>

      {popular.length ? (
        <section id="popular-translators" className="mx-auto mt-16 w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <p className="section-kicker">Most loved</p>
          <h2 className="font-display text-ink mt-1 text-3xl font-bold tracking-tight sm:text-4xl">Popular text translators</h2>
          <ul className="mt-6 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
            {popular.map((item) => (
              <li key={item.slug}>
                <Link href={`/translators/${item.slug}`} className="font-display text-ink text-lg font-bold hover:text-brand-700">
                  {item.name}
                </Link>
                <p className="text-muted-ink mt-1 text-sm leading-6">{item.shortDescription}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {posts.length ? (
        <section id="from-the-blog" className="mx-auto mt-16 w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="section-kicker">Guides</p>
              <h2 className="font-display text-ink mt-1 text-3xl font-bold tracking-tight sm:text-4xl">From the blog</h2>
            </div>
            <Link href="/blog" className="inline-flex items-center gap-1 text-sm font-bold text-brand-700 hover:text-brand-800">
              All guides <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
          <ul className="mt-6 grid gap-6 md:grid-cols-3">
            {posts.map((post) => (
              <li key={post.slug} className="rounded-2xl border border-border bg-white p-5">
                <Link href={`/blog/${post.slug}`} className="font-display text-ink text-lg font-bold leading-snug hover:text-brand-700">
                  {post.title}
                </Link>
                <p className="text-muted-ink mt-2 text-sm leading-6">{post.excerpt}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section id="faq" className="mx-auto mt-16 w-full max-w-4xl px-4 sm:px-6 lg:px-8">
        <h2 className="font-display text-ink text-3xl font-bold tracking-tight sm:text-4xl">Frequently asked questions</h2>
        <dl className="mt-6 space-y-6">
          {HOME_FAQ.map((item) => (
            <div key={item.question}>
              <dt className="font-display text-ink text-lg font-bold">{item.question}</dt>
              <dd className="text-muted-ink mt-2 leading-7">{item.answer}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
