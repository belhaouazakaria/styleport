import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { SearchIndexingTable } from "@/components/admin/search-indexing-table";
import type { SearchIndexingAdminData, SearchIndexingAdminRow } from "@/lib/seo/search-indexing-admin";

function row(overrides: Partial<SearchIndexingAdminRow>): SearchIndexingAdminRow {
  return {
    id: "t1", slug: "jester-translator", name: "Jester", createdAt: "2026-11-01T00:00:00.000Z",
    status: "NOINDEX", live: false, policyLocked: false, hasUniquePage: false,
    targetKeyword: "jester translator", keywordVolume: null, volumeSort: -1,
    gscImpressions: 0, gscClicks: 0, uses90: 0, isNew: false,
    listed: false, listingReason: "LOW_USE", listingOverride: null, uses30: 0,
    reviewedAt: null, decidedAt: null, decidedBy: null, history: [],
    ...overrides,
  };
}

const data: SearchIndexingAdminData = {
  rows: [
    row({ id: "a", name: "Jester", keywordVolume: "100-1K", volumeSort: 1000 }),
    row({ id: "b", slug: "love-translator", name: "Love", status: "INDEXED", live: true, hasUniquePage: true, keywordVolume: "1K-10K", volumeSort: 10000 }),
    row({ id: "c", slug: "cupcakke-translator", name: "Cupcakke", policyLocked: true }),
  ],
  summary: { total: 3, live: 1, indexed: 1, pending: 0, noindex: 2, undecided: 2, newUndecided: 0, policyLocked: 1, listed: 1 },
  weeklyIndexed: 1,
  weeklyCap: 10,
  gscSince: null,
};

afterEach(() => vi.unstubAllGlobals());

describe("SearchIndexingTable", () => {
  it("sorts by volume, shows status, and hides actions for policy-locked rows", () => {
    render(<SearchIndexingTable data={data} />);
    const names = screen.getAllByRole("row").slice(1).map((tr) => tr.textContent ?? "");
    expect(names[0]).toContain("Love");
    expect(names[0]).toContain("Live in search");
    expect(names[1]).toContain("Jester");
    expect(names[2]).toContain("Policy locked");
    expect(screen.getByText("1 / 10")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Index" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Revert to noindex" })).toHaveLength(1);
  });

  it("asks before going over the weekly cap and resends with confirmation", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: { status: "NEEDS_CONFIRMATION", outcomes: [], weeklyIndexed: 10, weeklyCap: 10, wouldIndex: 1 } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: { status: "APPLIED", outcomes: [{ translatorId: "a", slug: "jester-translator", from: "NOINDEX", to: "CONTENT_PENDING" }], weeklyIndexed: 10, weeklyCap: 10 } }) });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("confirm", vi.fn(() => true));

    render(<SearchIndexingTable data={data} />);
    fireEvent.click(screen.getByRole("button", { name: "Index" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ translatorIds: ["a"], action: "index", confirmOverCap: true });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });
});
