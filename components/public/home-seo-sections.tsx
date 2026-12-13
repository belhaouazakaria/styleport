import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { BlogCard, type BlogCardPost } from "@/components/public/blog-card";
import { FaqAccordion } from "@/components/public/faq-accordion";
import { JsonLdScript } from "@/components/seo/json-ld";

export interface HomePopularTranslator {
  slug: string;
  name: string;
  shortDescription: string;
}

export type HomeBlogTeaser = BlogCardPost;

const HOW_IT_WORKS = [
  {
    title: "Pick a style",
    body: "Browse translators for tones, eras, slang, characters and formats, from Shakespearean English to emoji.",
    sample: "Shakespearean · Gen Z · Pirate · Formal",
    badge: "bg-brand-400",
    shadow: "#14b8a6",
  },
  {
    title: "Add your text",
    body: "Type or paste a message, caption, email or idea. Short and long text both work.",
    sample: "“I can’t make it tonight, sorry.”",
    badge: "bg-supporting-300",
    shadow: "#60c5f7",
  },
  {
    title: "Copy your twist",
    body: "Get a rewritten version in seconds, then copy it, regenerate it or try a different voice.",
    sample: "“Alas, this eve I cannot attend.”",
    badge: "bg-[#ffe079]",
    shadow: "#ff7a59",
  },
] as const;

const POPULAR_TONES = [
  {
    badge: "bg-brand-500 text-white",
    shadow: "hover:shadow-[5px_5px_0_#14b8a6]",
  },
  {
    badge: "bg-[#ffe079] text-ink",
    shadow: "hover:shadow-[5px_5px_0_#ffc145]",
  },
  {
    badge: "bg-supporting-300 text-ink",
    shadow: "hover:shadow-[5px_5px_0_#60c5f7]",
  },
  {
    badge: "bg-accent-500 text-white",
    shadow: "hover:shadow-[5px_5px_0_#ff7a59]",
  },
] as const;

function initialFor(name: string) {
  const letter = name.trim().match(/[A-Za-z0-9]/)?.[0];
  return (letter || "S").toUpperCase();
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
    answer:
      "Yes. You can use the translators without creating an account. We show ads to keep the site free.",
  },
  {
    question: "Are the results always accurate?",
    answer:
      "SayTwist is built for creative and stylistic rewriting. Results are AI generated, so review them before using them somewhere important. For real language translation, especially for legal, medical or official use, ask a qualified human translator.",
  },
  {
    question: "Can I request a new translator?",
    answer:
      "Yes. Use the create translator page to suggest a style or voice you would like to see, and we review requests regularly.",
  },
];

export function HomeSeoSections({
  popular,
  posts,
}: {
  popular: HomePopularTranslator[];
  posts: HomeBlogTeaser[];
}) {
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

      <section
        id="how-it-works"
        className="mx-auto mt-20 w-full max-w-7xl px-4 sm:px-6 lg:px-8"
      >
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="section-kicker">Simple by design</p>
            <h2 className="font-display text-ink mt-1 text-3xl font-bold tracking-tight sm:text-4xl">
              How SayTwist works
            </h2>
          </div>
          <p className="text-muted-ink max-w-sm text-sm leading-6">
            Three steps, no account, no install. Your words go in plain and come
            out with a twist.
          </p>
        </div>
        <div className="relative mt-8">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-[8%] hidden h-3 w-[84%] -translate-y-1/2 rounded-full bg-[linear-gradient(90deg,#14b8a6_0_33%,#60c5f7_33%_66%,#ff7a59_66%)] opacity-60 md:block"
          />
          <ol className="relative grid gap-5 md:grid-cols-3">
            {HOW_IT_WORKS.map((step, index) => (
              <li
                key={step.title}
                className={`sticker-border relative rounded-[1.5rem] border-2 bg-white p-6 shadow-[6px_6px_0_var(--step-shadow)] ${index === 1 ? "md:translate-y-4" : ""}`}
                style={{ ["--step-shadow" as string]: step.shadow }}
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`font-display sticker-border text-ink flex h-11 w-11 items-center justify-center rounded-full border-2 text-xl font-bold ${step.badge}`}
                  >
                    {index + 1}
                  </span>
                  <h3 className="font-display text-ink text-xl font-bold">
                    {step.title}
                  </h3>
                </div>
                <p className="text-muted-ink mt-3 text-sm leading-6">
                  {step.body}
                </p>
                <p className="bg-muted-surface text-ink mt-4 rounded-xl px-3 py-2 text-sm font-semibold">
                  {step.sample}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {popular.length ? (
        <section
          id="popular-translators"
          className="mx-auto mt-24 w-full max-w-7xl px-4 sm:px-6 lg:px-8"
        >
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="section-kicker">Most loved</p>
              <h2 className="font-display text-ink mt-1 text-3xl font-bold tracking-tight sm:text-4xl">
                Popular text translators
              </h2>
            </div>
            <Link
              href="/translators"
              className="text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 text-sm font-bold"
            >
              All translators{" "}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {popular.map((item, index) => {
              const tone = POPULAR_TONES[index % POPULAR_TONES.length];
              return (
                <li key={item.slug}>
                  <Link
                    href={`/translators/${item.slug}`}
                    className={`group sticker-border flex h-full items-start gap-4 rounded-[1.25rem] border-2 bg-white p-5 transition motion-safe:hover:-translate-y-1 ${tone.shadow}`}
                  >
                    <span
                      className={`font-display flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-xl font-bold ${tone.badge}`}
                      aria-hidden="true"
                    >
                      {initialFor(item.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="font-display text-ink flex items-center gap-1 text-lg leading-snug font-bold">
                        {item.name.replace(/\s+Translator$/i, "")}
                        <ArrowRight
                          className="h-4 w-4 shrink-0 opacity-0 transition group-hover:translate-x-0.5 group-hover:opacity-100"
                          aria-hidden="true"
                        />
                      </span>
                      <span className="text-muted-ink mt-1 line-clamp-2 block text-sm leading-6">
                        {item.shortDescription}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {posts.length ? (
        <section
          id="from-the-blog"
          className="mx-auto mt-24 w-full max-w-7xl px-4 sm:px-6 lg:px-8"
        >
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="section-kicker">Guides</p>
              <h2 className="font-display text-ink mt-1 text-3xl font-bold tracking-tight sm:text-4xl">
                From the blog
              </h2>
            </div>
            <Link
              href="/blog"
              className="text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 text-sm font-bold"
            >
              All guides <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
          <ul className="mt-8 grid gap-6 md:grid-cols-3">
            {posts.map((post, index) => (
              <li key={post.slug}>
                <BlogCard post={post} index={index} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section
        id="faq"
        className="mx-auto mt-24 w-full max-w-7xl px-4 sm:px-6 lg:px-8"
      >
        <div className="grid gap-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-14">
          <div className="lg:sticky lg:top-24 lg:self-start">
            <p className="section-kicker">Good to know</p>
            <h2 className="font-display text-ink mt-1 text-3xl font-bold tracking-tight sm:text-4xl">
              Frequently asked questions
            </h2>
            <p className="text-muted-ink mt-3 max-w-sm leading-7">
              Still curious? Read our{" "}
              <Link
                href="/editorial-policy"
                className="text-brand-700 hover:text-brand-800 font-bold"
              >
                editorial policy
              </Link>{" "}
              or{" "}
              <Link
                href="/contact"
                className="text-brand-700 hover:text-brand-800 font-bold"
              >
                get in touch
              </Link>
              .
            </p>
            <div
              aria-hidden="true"
              className="mt-8 hidden rotate-[-3deg] rounded-[1.4rem] bg-[#ffe079] px-5 py-4 shadow-[6px_6px_0_#ff7a59] lg:inline-block"
            >
              <p className="text-accent-700 text-xs font-extrabold tracking-widest uppercase">
                Free
              </p>
              <p className="font-display text-ink mt-1 text-lg font-bold">
                No account needed
              </p>
            </div>
          </div>
          <FaqAccordion items={HOME_FAQ} />
        </div>
      </section>
    </>
  );
}
