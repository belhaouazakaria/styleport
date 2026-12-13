/**
 * Archives translators nobody uses and permanently redirects each one to the
 * closest kept translator (lib/seo/translator-archive.ts).
 *
 * A translator is archived when it is older than 30 days, had zero
 * translations in the last 30 days, has no unique page, is not chosen for
 * search indexing, is not linked from navigation and is not referenced by a
 * blog post. Archiving is reversible from the admin (unarchive), and the
 * redirect stops applying as soon as the translator is active again.
 *
 * Dry run by default:   npx tsx scripts/seo-archive-unused-translators.ts
 * Archive + redirects:  npx tsx scripts/seo-archive-unused-translators.ts --apply
 */
import { translatorSlugsInPost } from "@/lib/blog/data";
import { listPublishedBlogPosts } from "@/lib/blog/store";
import { prisma } from "@/lib/prisma";
import { applyTranslatorArchive, planUnusedTranslatorArchive } from "@/lib/seo/translator-archive";

async function main() {
  const apply = process.argv.includes("--apply");
  const posts = await listPublishedBlogPosts().catch(() => []);
  const blogSlugs = posts.flatMap((post) => translatorSlugsInPost(post));
  const plan = await planUnusedTranslatorArchive({ blogSlugs });

  for (const item of plan) {
    console.log(`${item.slug}\t-> ${item.redirectTo ? `/translators/${item.redirectTo}` : "/translators"}`);
  }
  const toDirectory = plan.filter((item) => !item.redirectTo).length;
  console.log(`\n${plan.length} translators to archive (${plan.length - toDirectory} to a translator, ${toDirectory} to /translators). Blog-protected slugs: ${new Set(blogSlugs).size}.`);

  if (!apply) {
    console.log("Dry run. Re-run with --apply to archive.");
    return;
  }
  await applyTranslatorArchive(plan);
  console.log(`Archived ${plan.length} translators and stored their redirects.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
