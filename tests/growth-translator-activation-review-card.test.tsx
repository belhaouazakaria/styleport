import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { TranslatorActivationReviewCard } from "@/components/admin/translator-activation-review-card";
import { translatorActivationSchema } from "@/lib/growth/approvals/contracts";

const snapshot = translatorActivationSchema.parse({
  action: "ACTIVATE_TRANSLATOR",
  translatorId: "t1",
  contentChecksum: "a".repeat(64),
  name: "Enigmatic Oracle Translator",
  slug: "enigmatic-oracle-translator",
  shortDescription: "Cryptic oracle riddles.",
  category: "Fancy",
  modes: ["Classic"],
  seoTitle: "Enigmatic Oracle Translator - Mystical",
  seoDescription: "Mystical oracle text.",
  exampleOriginal: "Let's meet tomorrow.",
  exampleTransformed: "On the morrow's breath, we convene.",
  promptPreview: "Translate into an oracle.",
  readiness: "NEEDS_EDITING",
  adminUrl: "https://saytwist.com/admin/translators",
  publicUrl: "https://saytwist.com/translators/enigmatic-oracle-translator",
});
const review = { id: "r1", snapshotChecksum: "b".repeat(64), expiresAt: new Date("2026-12-20T00:00:00Z") };

it("shows a pending translator activation review with decision buttons", () => {
  render(<TranslatorActivationReviewCard review={review} snapshot={snapshot} status="PENDING" />);
  expect(screen.getByText("Enigmatic Oracle Translator")).toBeInTheDocument();
  expect(screen.getByText("Needs editing")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Approve and publish translator" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
});

it("shows no buttons once the review is closed", () => {
  render(<TranslatorActivationReviewCard review={review} snapshot={snapshot} status="APPROVED" />);
  expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  expect(screen.getByText("This review is closed.")).toBeInTheDocument();
});
