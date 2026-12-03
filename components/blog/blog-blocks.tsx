import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { EmbeddedIdeaTranslator } from "@/components/public/embedded-idea-translator";
import { blogHeadingId } from "@/lib/blog/headings";
import type { BlogBlock } from "@/lib/blog/types";

export interface BlogTranslatorRef {
  slug: string;
  name: string;
}

/**
 * Renders validated blog blocks as plain semantic HTML. Text is rendered as
 * React text nodes only, so model output can never inject markup. Spacing is
 * deliberately generous between sections so AdSense auto ads find natural
 * break points without needing manual ad units inside the article.
 */
export function BlogBlocks({ blocks, translators }: { blocks: BlogBlock[]; translators: BlogTranslatorRef[] }) {
  const bySlug = new Map(translators.map((item) => [item.slug, item]));
  return (
    <div className="min-w-0 space-y-6 text-base leading-8 text-muted-ink sm:text-[1.05rem]">
      {blocks.map((block, index) => {
        switch (block.type) {
          case "INTRO":
            return (
              <p key={index} className="font-display border-l-4 border-brand-400 pl-5 text-xl font-bold leading-8 text-ink sm:text-2xl sm:leading-9">
                {block.text}
              </p>
            );
          case "PARAGRAPH":
            return <p key={index}>{block.text}</p>;
          case "HEADING":
            return block.level === 2 ? (
              <h2 key={index} id={blogHeadingId(block.text)} className="font-display scroll-mt-24 pt-10 text-3xl font-bold leading-tight tracking-tight text-ink">
                {block.text}
              </h2>
            ) : (
              <h3 key={index} id={blogHeadingId(block.text)} className="font-display scroll-mt-24 pt-4 text-xl font-bold text-ink">
                {block.text}
              </h3>
            );
          case "LIST": {
            const Tag = block.ordered ? "ol" : "ul";
            return (
              <Tag key={index} className={`space-y-3 pl-6 ${block.ordered ? "list-decimal" : "list-disc"} marker:font-bold marker:text-brand-600`}>
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} className="pl-1">
                    <span className="font-semibold text-ink">{item.text}</span>
                    {item.note ? <span className="block text-muted-ink">{item.note}</span> : null}
                  </li>
                ))}
              </Tag>
            );
          }
          case "EXAMPLES":
            return (
              <div key={index} className="space-y-4">
                {block.items.map((item, itemIndex) => (
                  <figure key={itemIndex} className="overflow-hidden rounded-2xl border border-border bg-white">
                    <div className="border-b border-dashed border-border px-5 py-3">
                      <p className="section-kicker">Before</p>
                      <p className="mt-1 text-ink">{item.before}</p>
                    </div>
                    <div className="bg-brand-50 px-5 py-3">
                      <p className="section-kicker">After</p>
                      <p className="mt-1 font-semibold text-ink">{item.after}</p>
                    </div>
                    {item.why ? <figcaption className="px-5 py-3 text-sm text-muted-ink">{item.why}</figcaption> : null}
                  </figure>
                ))}
              </div>
            );
          case "CALLOUT":
            return (
              <aside key={index} className="rounded-2xl bg-[#fff0c7] p-5 sm:p-6">
                {block.heading ? <p className="font-display text-lg font-bold text-ink">{block.heading}</p> : null}
                <p className={block.heading ? "mt-2" : ""}>{block.text}</p>
              </aside>
            );
          case "TRANSLATOR_CTA": {
            const translator = bySlug.get(block.translatorSlug);
            if (!translator) return null;
            return (
              <aside key={index} className="rounded-3xl bg-ink p-6 text-white sm:p-8">
                <p className="font-display text-2xl font-bold">{block.heading}</p>
                <p className="mt-2 text-white/80">{block.body}</p>
                <Link
                  href={`/translators/${translator.slug}`}
                  className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-brand-400 px-5 py-2 text-sm font-bold text-ink transition hover:bg-brand-300"
                >
                  {block.buttonLabel}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </aside>
            );
          }
          case "EMBEDDED_TRANSLATOR": {
            const translator = bySlug.get(block.translatorSlug);
            if (!translator) return null;
            return (
              <EmbeddedIdeaTranslator key={index} slug={translator.slug} name={translator.name} heading={block.heading} helperText={block.helperText} />
            );
          }
        }
      })}
    </div>
  );
}
