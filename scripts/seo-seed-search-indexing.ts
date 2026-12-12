/**
 * One-off seed for per-translator search indexing decisions
 * (lib/seo/search-indexing.ts).
 *
 * Marks INDEXED every active translator whose latest reviewed, published
 * editorial draft has unique page blocks and that is not policy-noindex.
 * Every other translator keeps the default (NOINDEX), so it drops out of
 * Google's index and the sitemap. Existing decisions are never overwritten.
 *
 * Dry run by default:   npx tsx scripts/seo-seed-search-indexing.ts
 * Write the decisions:  npx tsx scripts/seo-seed-search-indexing.ts --apply
 */
import { prisma } from "@/lib/prisma";
import { isPolicyNoindex } from "@/lib/seo/index-policy";
import { getSearchIndexingMap, setSearchIndexing } from "@/lib/seo/search-indexing";
import { parseTranslatorPage } from "@/lib/translator-page";

async function main() {
  const apply = process.argv.includes("--apply");
  const translators = await prisma.translator.findMany({
    where: { isActive: true, archivedAt: null, slug: { not: "" } },
    select: {
      id: true,
      slug: true,
      name: true,
      editorialDrafts: {
        where: { status: "PUBLISHED", reviewedById: { not: null }, reviewedAt: { not: null }, publishedAt: { not: null } },
        select: { payload: true },
        orderBy: { publishedAt: "desc" },
        take: 1,
      },
    },
    orderBy: { slug: "asc" },
  });
  const existing = await getSearchIndexingMap(prisma, { fresh: true });

  const toIndex = translators.filter((translator) => {
    const payload = translator.editorialDrafts[0]?.payload as { page?: unknown } | null | undefined;
    return parseTranslatorPage(payload?.page) !== null && !isPolicyNoindex(translator.slug);
  });

  console.log(`Active translators: ${translators.length}`);
  console.log(`Existing decisions: ${existing.size}`);
  console.log(`With a reviewed unique page (to mark INDEXED): ${toIndex.length}`);

  let written = 0;
  for (const translator of toIndex) {
    const current = existing.get(translator.id);
    if (current) {
      console.log(`  skip  ${translator.slug} (already ${current.status})`);
      continue;
    }
    const targetKeyword = translator.name.toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ").trim();
    console.log(`  ${apply ? "index" : "would index"} ${translator.slug}`);
    if (apply) {
      await setSearchIndexing(translator.id, {
        status: "INDEXED",
        targetKeyword,
        note: "Seeded: had a reviewed unique page when per-translator indexing launched",
      });
      written += 1;
    }
  }

  console.log(apply ? `Wrote ${written} decisions.` : "Dry run. Re-run with --apply to write.");
  console.log(`Everything else stays NOINDEX: ${translators.length - toIndex.length} translators.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
