import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { HOME_FAQ, HomeSeoSections } from "@/components/public/home-seo-sections";

describe("HomeSeoSections", () => {
  it("renders popular translators, blog cards and every FAQ answer", () => {
    render(
      <HomeSeoSections
        popular={[{ slug: "pirate-translator", name: "Pirate Translator", shortDescription: "Talk like a pirate." }]}
        posts={[{ slug: "pirate-guide", title: "Pirate phrases", excerpt: "Ahoy.", publishedAt: "2026-12-01T00:00:00.000Z", wordCount: 1320 }]}
      />,
    );

    expect(screen.getByRole("link", { name: /Talk like a pirate/ })).toHaveAttribute("href", "/translators/pirate-translator");
    expect(screen.getByRole("link", { name: "Pirate phrases" })).toHaveAttribute("href", "/blog/pirate-guide");
    expect(screen.getByText("6 min read")).toBeInTheDocument();
    for (const item of HOME_FAQ) {
      // Answers stay in the HTML (native <details>) so crawlers and FAQ schema match.
      expect(screen.getByText(item.answer)).toBeInTheDocument();
    }
  });

  it("hides the popular and blog sections when empty", () => {
    const { container } = render(<HomeSeoSections popular={[]} posts={[]} />);
    expect(container.querySelector("#popular-translators")).toBeNull();
    expect(container.querySelector("#from-the-blog")).toBeNull();
  });
});
