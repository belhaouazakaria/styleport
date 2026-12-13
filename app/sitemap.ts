import type { MetadataRoute } from "next";

import { getIndexableBlogSlugsForSitemap } from "@/lib/blog/data";
import { getIndexableIdeaSlugsForSitemap } from "@/lib/data/ideas";
import { getIndexableTranslatorSlugsForSitemap } from "@/lib/data/translators";
import { getAppBaseUrl } from "@/lib/env";

export const dynamic = "force-dynamic";

const STATIC_INDEXABLE_ROUTES = [
  "/",
  "/translators",
  "/about",
  "/editorial-policy",
  "/contact",
  "/privacy",
  "/terms",
  "/disclaimer",
  "/cookies",
] as const;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = getAppBaseUrl().toString().replace(/\/$/, "");

  let translators: Awaited<
    ReturnType<typeof getIndexableTranslatorSlugsForSitemap>
  > = [];
  let ideas: Awaited<ReturnType<typeof getIndexableIdeaSlugsForSitemap>> = [];

  const [translatorResult, ideaResult, blogResult] = await Promise.allSettled([
    getIndexableTranslatorSlugsForSitemap(),
    getIndexableIdeaSlugsForSitemap(),
    getIndexableBlogSlugsForSitemap(),
  ]);
  const blogPosts = blogResult.status === "fulfilled" ? blogResult.value : [];

  if (translatorResult.status === "fulfilled") {
    translators = translatorResult.value;
  } else {
    console.error(
      "[sitemap] Failed to load translator entries. Continuing without translator entries.",
      translatorResult.reason,
    );
  }

  if (ideaResult.status === "fulfilled") {
    ideas = ideaResult.value;
  } else {
    console.error(
      "[sitemap] Failed to load Idea entries. Continuing without Idea entries.",
      ideaResult.reason,
    );
  }

  const staticEntries: MetadataRoute.Sitemap = STATIC_INDEXABLE_ROUTES.map(
    (path) => ({
      url: `${base}${path}`,
      changeFrequency: path === "/" ? "daily" : "monthly",
      priority: path === "/" ? 1 : 0.6,
    }),
  );

  const ideaHubEntry: MetadataRoute.Sitemap = ideas.length ? [{
    url: `${base}/ideas`,
    changeFrequency: "weekly",
    priority: 0.7,
    lastModified: ideas[0].updatedAt,
  }] : [];
  const translatorEntries: MetadataRoute.Sitemap = translators.map(
    (translator) => ({
      url: `${base}/translators/${translator.slug}`,
      changeFrequency: "weekly",
      priority: 0.8,
      lastModified: translator.updatedAt,
    }),
  );

  const ideaEntries: MetadataRoute.Sitemap = ideas.map((idea) => ({
    url: `${base}/ideas/${idea.slug}`,
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: idea.updatedAt,
  }));

  const blogEntries: MetadataRoute.Sitemap = blogPosts.length
    ? [
        { url: `${base}/blog`, changeFrequency: "weekly", priority: 0.7, lastModified: blogPosts[0].updatedAt },
        ...blogPosts.map((post) => ({
          url: `${base}/blog/${post.slug}`,
          changeFrequency: "monthly" as const,
          priority: 0.7,
          lastModified: post.updatedAt,
        })),
      ]
    : [];

  return [...staticEntries, ...ideaHubEntry, ...translatorEntries, ...ideaEntries, ...blogEntries];
}
