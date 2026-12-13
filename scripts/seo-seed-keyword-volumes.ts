/**
 * Stores Keyword Planner volumes on translators' search indexing records
 * (lib/seo/search-indexing.ts) from a TSV with "slug" and "volume" columns,
 * for example the indexing-requests/noindex-draft-*.tsv research file.
 * Existing volumes are never overwritten. "-" or empty means no data and is
 * skipped.
 *
 * Dry run:  npx tsx scripts/seo-seed-keyword-volumes.ts path/to/file.tsv
 * Write:    npx tsx scripts/seo-seed-keyword-volumes.ts path/to/file.tsv --apply
 */
import { readFile } from "node:fs/promises";

import { prisma } from "@/lib/prisma";
import { normalizeVolume } from "@/lib/seo/keyword-planner";
import { getSearchIndexingMap, searchIndexingFor, setSearchIndexing } from "@/lib/seo/search-indexing";

async function main() {
  const file = process.argv.find((arg) => arg.endsWith(".tsv"));
  if (!file) throw new Error("Pass the TSV file path.");
  const apply = process.argv.includes("--apply");
  const [header, ...lines] = (await readFile(file, "utf8")).split(/\r?\n/).filter(Boolean);
  const columns = header.split("\t");
  const slugColumn = columns.indexOf("slug");
  const volumeColumn = columns.indexOf("volume");
  if (slugColumn < 0 || volumeColumn < 0) throw new Error("The TSV needs slug and volume columns.");

  const volumes = new Map<string, string>();
  for (const line of lines) {
    const cells = line.split("\t");
    const volume = normalizeVolume(cells[volumeColumn]);
    if (cells[slugColumn] && volume) volumes.set(cells[slugColumn], volume);
  }

  const translators = await prisma.translator.findMany({ where: { slug: { in: [...volumes.keys()] } }, select: { id: true, slug: true } });
  const decisions = await getSearchIndexingMap(prisma, { fresh: true });
  let written = 0;
  for (const translator of translators) {
    if (searchIndexingFor(decisions, translator.id).keywordVolume) continue;
    const volume = volumes.get(translator.slug)!;
    console.log(`${translator.slug}\t${volume}`);
    if (apply) await setSearchIndexing(translator.id, { keywordVolume: volume });
    written += 1;
  }
  console.log(`\n${written} volume(s) ${apply ? "stored" : "to store (dry run)"}; ${volumes.size} rows in the file, ${translators.length} matched translators.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
