import { prisma } from "@/lib/prisma";
import { getPublishedBlogPost, listPublishedBlogPosts } from "@/lib/blog/store";
import type { BlogPost } from "@/lib/blog/types";

export interface PublicTranslatorRef {
  slug: string;
  name: string;
  shortDescription: string;
}

export async function getPublicTranslatorRefs(slugs: string[]): Promise<PublicTranslatorRef[]> {
  const unique = [...new Set(slugs)].filter(Boolean);
  if (!unique.length) return [];
  const rows = await prisma.translator.findMany({
    where: { slug: { in: unique }, isActive: true, archivedAt: null },
    select: { slug: true, name: true, shortDescription: true },
  });
  return unique.map((slug) => rows.find((row) => row.slug === slug)).filter((row): row is PublicTranslatorRef => Boolean(row));
}

export function translatorSlugsInPost(post: BlogPost) {
  const slugs = post.blocks.flatMap((block) =>
    block.type === "TRANSLATOR_CTA" || block.type === "EMBEDDED_TRANSLATOR" ? [block.translatorSlug] : [],
  );
  return [...new Set([post.translatorSlug, ...slugs].filter((slug): slug is string => Boolean(slug)))];
}

export async function getBlogIndex() {
  return listPublishedBlogPosts();
}

export async function getBlogArticle(slug: string) {
  const post = await getPublishedBlogPost(slug);
  if (!post) return null;
  const [translators, all] = await Promise.all([getPublicTranslatorRefs(translatorSlugsInPost(post)), listPublishedBlogPosts()]);
  const others = all.filter((item) => item.slug !== post.slug);
  const related = [
    ...others.filter((item) => post.translatorSlug && item.translatorSlug === post.translatorSlug),
    ...others.filter((item) => !post.translatorSlug || item.translatorSlug !== post.translatorSlug),
  ].slice(0, 3);
  return { post, translators, related };
}

export async function getIndexableBlogSlugsForSitemap() {
  const posts = await listPublishedBlogPosts();
  return posts.map((post) => ({ slug: post.slug, updatedAt: new Date(post.updatedAt) }));
}
