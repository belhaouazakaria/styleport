import { AdminTopbar } from "@/components/admin/admin-topbar";
import { SearchIndexingTable } from "@/components/admin/search-indexing-table";
import { getSearchIndexingAdminData } from "@/lib/seo/search-indexing-admin";

export const dynamic = "force-dynamic";

export default async function AdminSearchIndexingPage() {
  const data = await getSearchIndexingAdminData();

  return (
    <>
      <AdminTopbar
        title="Search indexing"
        subtitle="Choose which translators Google may index. A page goes live in search only when it is set to Index and has a published unique page."
      />
      <main className="p-4 sm:p-6">
        <SearchIndexingTable data={data} />
      </main>
    </>
  );
}
