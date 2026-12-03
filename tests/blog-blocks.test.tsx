import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BlogBlocks } from "@/components/blog/blog-blocks";
import { blogTableOfContents } from "@/lib/blog/headings";
import { validBlogPost } from "./helpers/blog-fixture";

describe("BlogBlocks", () => {
  const post = validBlogPost();
  const translators = [
    { slug: "shakespearean-english-translator", name: "Shakespearean English Translator" },
    { slug: "fancy-english-translator", name: "Fancy English Translator" },
  ];

  it("renders semantic headings with anchor ids that match the table of contents", () => {
    const html = renderToStaticMarkup(<BlogBlocks blocks={post.blocks} translators={translators} />);
    for (const entry of blogTableOfContents(post.blocks)) expect(html).toContain(`id="${entry.id}"`);
    expect(html).toContain("<h2");
    expect(html).toContain("Before and after examples");
  });

  it("links the call to action to the translator page", () => {
    const html = renderToStaticMarkup(<BlogBlocks blocks={post.blocks} translators={translators} />);
    expect(html).toContain('href="/translators/fancy-english-translator"');
  });

  it("escapes markup in model text and drops tool blocks for unknown translators", () => {
    const hostile = post.blocks.map((block) =>
      block.type === "INTRO" ? { ...block, text: '<img src=x onerror="alert(1)">' } : block,
    );
    const html = renderToStaticMarkup(<BlogBlocks blocks={hostile} translators={[]} />);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("Want it fancier instead?");
  });
});
