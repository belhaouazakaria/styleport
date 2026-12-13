import { describe, expect, it } from "vitest";

import { decideListing, LISTING_MIN_USES, type ListingInput } from "@/lib/seo/translator-listing";

const base: ListingInput = { slug: "jester-translator", hasUniquePage: false, searchStatus: "NOINDEX", recentUses: 0, override: null };

describe("translator listing rule", () => {
  it("lists translators with a guide, a search decision or regular use", () => {
    expect(decideListing({ ...base, hasUniquePage: true })).toEqual({ listed: true, reason: "UNIQUE_PAGE" });
    expect(decideListing({ ...base, searchStatus: "CONTENT_PENDING" })).toEqual({ listed: true, reason: "SEARCH_SELECTED" });
    expect(decideListing({ ...base, recentUses: LISTING_MIN_USES })).toEqual({ listed: true, reason: "RECENT_USE" });
  });

  it("keeps rarely used translators reachable but unlinked", () => {
    expect(decideListing({ ...base, recentUses: LISTING_MIN_USES - 1 })).toEqual({ listed: false, reason: "LOW_USE" });
  });

  it("never links policy-locked translators unless an admin hides it anyway", () => {
    const locked = { ...base, slug: "cupcakke-translator", hasUniquePage: true, recentUses: 500 };
    expect(decideListing(locked)).toEqual({ listed: false, reason: "POLICY_LOCKED" });
    expect(decideListing({ ...locked, override: "LISTED" })).toEqual({ listed: false, reason: "POLICY_LOCKED" });
  });

  it("applies admin overrides", () => {
    expect(decideListing({ ...base, override: "LISTED" })).toEqual({ listed: true, reason: "OVERRIDE_LISTED" });
    expect(decideListing({ ...base, hasUniquePage: true, override: "UNLISTED" })).toEqual({ listed: false, reason: "OVERRIDE_UNLISTED" });
  });
});
