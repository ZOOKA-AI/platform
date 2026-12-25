import { DataTable, MetricGrid, SectionView } from "@/components/admin/ui";
import { AdminDenied, adminPageContext } from "@/lib/admin/page-guard";
import { getDevelopment } from "@/lib/admin/sections";

export const metadata = { title: "التطوير — ZOOKA-AI" };

export default async function DevelopmentPage() {
  const admin = await adminPageContext();
  if (!admin) {
    return <AdminDenied />;
  }
  const data = await getDevelopment(admin.organizationId, admin.userId);
  const lang = admin.lang;

  return (
    <SectionView
      description={
        lang === "ar"
          ? "المهام المقترحة والمنفّذة، وكل ما ينتظر موافقتك قبل أي دمج أو نشر."
          : "Proposed and executed tasks, and everything waiting for your approval before any merge or release."
      }
      lang={lang}
      title={lang === "ar" ? "مركز التطوير والإصلاح" : "Development & repair"}
    >
      <MetricGrid lang={lang} metrics={data.metrics} />
      {data.tables.map((table) => (
        <DataTable key={table.key} lang={lang} table={table} />
      ))}
    </SectionView>
  );
}
