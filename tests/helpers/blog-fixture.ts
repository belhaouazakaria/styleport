import type { GeneratedBlogPost } from "@/lib/blog/types";

const SUBJECTS = ["A careful writer", "Your best friend", "A busy manager", "The new intern", "A patient teacher", "Your grandmother", "A tired parent", "The group chat"];
const VERBS = ["rewrites", "polishes", "tests", "reshapes", "tightens", "softens", "sharpens", "refreshes"];
const OBJECTS = ["every opening line", "the final sentence", "a long reply", "a quick apology", "the birthday note", "a stubborn email", "the weekend plan", "an old caption"];
const ENDINGS = ["before anyone else reads it", "so the meaning stays clear", "until it sounds natural", "while keeping the facts intact", "without losing the joke", "and checks the tone twice"];

/** Deterministic, all-distinct sentences so duplicate and filler checks stay honest. */
export function sentences(count: number, offset = 0) {
  return Array.from({ length: count }, (_, i) => {
    const n = i + offset;
    return `${SUBJECTS[n % 8]} ${VERBS[(n * 3) % 8]} ${OBJECTS[(n * 5) % 8]} ${ENDINGS[n % 6]}, round ${n + 1}.`;
  }).join(" ");
}

export function validBlogPost(overrides: Partial<GeneratedBlogPost> = {}): GeneratedBlogPost {
  return {
    title: "How to Write Like Shakespeare in a Text Message",
    slug: "write-like-shakespeare-in-a-text-message",
    excerpt: "A practical guide to Elizabethan phrasing you can actually use in a text, with before and after examples.",
    seoTitle: "How to Write Like Shakespeare in Texts",
    seoDescription: "Learn how to write like Shakespeare in everyday texts with simple rules, real before and after examples and a free tool to try.",
    primaryKeyword: "write like shakespeare",
    secondaryKeywords: ["shakespearean phrases", "thee thou thy"],
    blocks: [
      { type: "INTRO", text: "If you want to write like shakespeare in a text message, start with three small habits: swap pronouns, flip word order and add one dramatic flourish." },
      { type: "HEADING", level: 2, text: "Why people write like Shakespeare" },
      { type: "PARAGRAPH", text: sentences(18, 0) },
      { type: "HEADING", level: 2, text: "The three rules that do most of the work" },
      { type: "PARAGRAPH", text: sentences(18, 18) },
      { type: "LIST", ordered: true, items: [{ text: "Swap you for thou when speaking to one person", note: "Use thee after a verb." }, { text: "Put the verb before the subject in questions" }] },
      { type: "HEADING", level: 2, text: "Before and after examples" },
      { type: "EXAMPLES", items: [{ before: "I am running late, sorry.", after: "Alas, I tarry on the road. Pray forgive me.", why: "Short archaic verbs carry the tone." }, { before: "Can you send me the file?", after: "Wouldst thou send unto me the scroll?" }] },
      { type: "HEADING", level: 2, text: "Try it yourself" },
      { type: "EMBEDDED_TRANSLATOR", translatorSlug: "shakespearean-english-translator", heading: "Twist your own text", helperText: "Paste a sentence and see it in Elizabethan English." },
      { type: "HEADING", level: 2, text: "Mistakes to avoid" },
      { type: "PARAGRAPH", text: sentences(18, 36) },
      { type: "HEADING", level: 2, text: "When it works best" },
      { type: "PARAGRAPH", text: sentences(18, 54) },
      { type: "TRANSLATOR_CTA", translatorSlug: "fancy-english-translator", heading: "Want it fancier instead?", body: "Try a more formal register.", buttonLabel: "Open the fancy translator" },
    ],
    faq: [
      { question: "Is Shakespearean English the same as Old English?", answer: sentences(4, 80) },
      { question: "Can I use thee and thou in an email?", answer: sentences(4, 90) },
      { question: "Does the translator keep my meaning?", answer: sentences(4, 100) },
    ],
    ...overrides,
  };
}
