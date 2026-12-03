// Renders the shared OG card to public/og-image.png (the static fallback used by
// metadata). Run with: npx tsx scripts/render-og-image.tsx
import { writeFile } from "node:fs/promises";
import path from "node:path";

import { ImageResponse } from "next/og";

import { SayTwistOgCard } from "../lib/og-card";

async function main() {
  const image = new ImageResponse(<SayTwistOgCard />, { width: 1200, height: 630 });
  const bytes = Buffer.from(await image.arrayBuffer());
  await writeFile(path.join(process.cwd(), "public", "og-image.png"), bytes);
  console.log(`wrote public/og-image.png (${bytes.length} bytes)`);
}

void main();
