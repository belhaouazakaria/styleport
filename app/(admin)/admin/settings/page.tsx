import { AdminTopbar } from "@/components/admin/admin-topbar";
import { SettingsForm } from "@/components/admin/settings-form";
import { getAppSettings } from "@/lib/settings";
import { prisma } from "@/lib/prisma";
import { getAvailableModels } from "@/lib/model-catalog";
import { getAutoFeaturedSummary } from "@/lib/data/translators";
import { ShareUnlockStats } from "@/components/admin/share-unlock-stats";
import { getShareUnlockStats } from "@/lib/share-unlock/service";

export const dynamic = "force-dynamic";

export default async function AdminSettingsPage() {
  const [settings, translators, modelOptions, autoFeatured, shareStats] = await Promise.all([
    getAppSettings(),
    prisma.translator.findMany({
      where: { archivedAt: null },
      select: {
        id: true,
        slug: true,
        name: true,
        isActive: true,
      },
      orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }],
    }),
    getAvailableModels(),
    getAutoFeaturedSummary(),
    getShareUnlockStats(),
  ]);

  return (
    <>
      <AdminTopbar title="Settings" subtitle="Control global brand, discovery, model, monetization, and head-code defaults." />
      <main className="p-4 sm:p-6">
        <ShareUnlockStats stats={shareStats} />
        <SettingsForm
          initial={settings}
          translators={translators}
          modelOptions={modelOptions}
          autoFeatured={autoFeatured}
        />
      </main>
    </>
  );
}
