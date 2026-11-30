import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { NextStyles, tileLabel } from "@/components/translator/next-styles";
import { storeCarryText, takeCarryText } from "@/lib/carry-text";

const options = [
  { slug: "a", name: "Alpha" },
  { slug: "b", name: "Beta" },
  { slug: "current", name: "Current" },
];

describe("next style chips", () => {
  beforeEach(() => window.sessionStorage.clear());

  it("lists other styles, never the current one, as plain links", () => {
    render(<NextStyles options={options} sourceText="hello" currentSlug="current" />);
    expect(screen.getByRole("link", { name: "Alpha" }).getAttribute("href")).toBe("/translators/a");
    expect(screen.queryByRole("link", { name: "Current" })).toBeNull();
  });

  it("hands the text to the next page when a chip is tapped", () => {
    render(<NextStyles options={options} sourceText="hello there" currentSlug="current" />);
    fireEvent.click(screen.getByRole("link", { name: "Beta" }));
    expect(takeCarryText()).toBe("hello there");
    expect(takeCarryText()).toBe("");
  });

  it("renders nothing without text or alternatives", () => {
    const { container } = render(<NextStyles options={options} sourceText="  " currentSlug="current" />);
    expect(container.firstChild).toBeNull();
    const second = render(<NextStyles options={[{ slug: "current", name: "Current" }]} sourceText="hi" currentSlug="current" />);
    expect(second.container.firstChild).toBeNull();
  });

  it("drops the redundant Translator suffix from tile labels", () => {
    expect(tileLabel("Muffled Voice Translator")).toBe("Muffled Voice");
    expect(tileLabel("Opposite Translator Translator")).toBe("Opposite Translator");
    expect(tileLabel("Translator")).toBe("Translator");
    expect(tileLabel("Mockery")).toBe("Mockery");
  });

  it("caps carried text length", () => {
    storeCarryText("x".repeat(5000));
    expect(takeCarryText().length).toBe(2000);
  });
});
