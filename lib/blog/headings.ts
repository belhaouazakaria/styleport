import { slugify } from "@/lib/slugify";
import type { BlogBlock } from "@/lib/blog/types";

export function blogHeadingId(text: string) {
  return slugify(text) || "section";
}

export function blogTableOfContents(blocks: BlogBlock[]) {
  return blocks
    .filter((block): block is Extract<BlogBlock, { type: "HEADING" }> => block.type === "HEADING" && block.level === 2)
    .map((block) => ({ id: blogHeadingId(block.text), text: block.text }));
}
