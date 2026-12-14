import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.fn((to: string) => {
  throw new Error(`REDIRECT:${to}`);
});
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to) }));
vi.mock("@/components/sections/navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/sections/footer", () => ({ Footer: () => null }));
vi.mock("@/lib/settings", () => ({ getAppSettings: vi.fn(async () => ({ logoUrl: "", platformName: "SayTwist" })) }));

const getPublicIdeasPage = vi.fn();
vi.mock("@/lib/data/ideas", () => ({
  getPublicIdeaCategories: vi.fn(async () => []),
  getPublicIdeasPage: (...args: unknown[]) => getPublicIdeasPage(...args),
}));

import IdeasPage from "@/app/(public)/ideas/page";

describe("ideas hub", () => {
  beforeEach(() => {
    redirect.mockClear();
  });

  it("redirects to the blog while no idea is published", async () => {
    getPublicIdeasPage.mockResolvedValue({ ideas: [], total: 0, totalPages: 0 });
    await expect(IdeasPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("REDIRECT:/blog");
  });

  it("renders the hub once ideas exist", async () => {
    getPublicIdeasPage.mockResolvedValue({ ideas: [], total: 3, totalPages: 1 });
    await expect(IdeasPage({ searchParams: Promise.resolve({}) })).resolves.toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
  });
});
