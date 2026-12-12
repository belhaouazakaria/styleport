import type { ReactNode } from "react";

import { AdminMobileNav, AdminSidebar } from "@/components/admin/admin-sidebar";
import { countPendingAdminTranslatorComments } from "@/lib/data/comments";
import { countPendingAdminTranslatorRequests } from "@/lib/data/requests";
import { countNewUndecidedTranslators } from "@/lib/seo/search-indexing-admin";
import { getAppSettings } from "@/lib/settings";

export async function AdminShell({ children }: { children: ReactNode }) {
  const [pendingRequestCount, pendingCommentCount, newIndexingCount, settings] = await Promise.all([
    countPendingAdminTranslatorRequests(),
    countPendingAdminTranslatorComments(),
    countNewUndecidedTranslators(),
    getAppSettings(),
  ]);

  return (
    <div className="min-h-screen bg-page">
      <div className="mx-auto flex min-h-screen w-full max-w-[1600px]">
        <AdminSidebar
          pendingRequestCount={pendingRequestCount}
          pendingCommentCount={pendingCommentCount}
          newIndexingCount={newIndexingCount}
          logoUrl={settings.logoUrl}
          logoDesktopHeight={settings.logoDesktopHeight}
          logoMobileHeight={settings.logoMobileHeight}
        />
        <div className="min-w-0 flex-1">
          <AdminMobileNav
            pendingRequestCount={pendingRequestCount}
            pendingCommentCount={pendingCommentCount}
            newIndexingCount={newIndexingCount}
            logoUrl={settings.logoUrl}
            logoDesktopHeight={settings.logoDesktopHeight}
            logoMobileHeight={settings.logoMobileHeight}
          />
          {children}
        </div>
      </div>
    </div>
  );
}
