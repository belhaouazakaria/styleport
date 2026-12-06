import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";

describe("legacy hostname routing", () => {
  it("serves the singular translator hostname without a Next.js redirect", async () => {
    const redirects = (await nextConfig.redirects?.()) ?? [];
    expect(
      redirects.some((redirect) =>
        redirect.has?.some(
          (condition) =>
            condition.type === "host" &&
            condition.value === "translator.whattypeof.com",
        ),
      ),
    ).toBe(false);
  });

  it("retains the plural alias redirect to the canonical SayTwist site", async () => {
    const redirects = (await nextConfig.redirects?.()) ?? [];
    const pluralRules = redirects.filter((redirect) =>
      redirect.has?.some(
        (condition) =>
          condition.type === "host" &&
          condition.value === "translators.whattypeof.com",
      ),
    );

    expect(pluralRules).toHaveLength(2);
    expect(pluralRules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "/",
          destination: "https://saytwist.com/",
          permanent: true,
        }),
        expect.objectContaining({
          source: "/:path+",
          destination: "https://saytwist.com/:path+",
          permanent: true,
        }),
      ]),
    );
  });

  it("lets both served hostnames use the self-hosted ads.txt", async () => {
    const redirects = (await nextConfig.redirects?.()) ?? [];
    expect(redirects.some((redirect) => redirect.source === "/ads.txt")).toBe(false);
  });

  it("keeps only the translator.whattypeof.com mirror out of search indexes", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const robots = rules.filter((rule) =>
      rule.headers.some((header) => header.key === "X-Robots-Tag"),
    );

    expect(robots).toHaveLength(1);
    expect(robots[0].has).toEqual([
      { type: "host", value: "translator.whattypeof.com" },
    ]);
    expect(robots[0].headers).toEqual([
      { key: "X-Robots-Tag", value: "noindex, follow" },
    ]);
  });
});
