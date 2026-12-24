import { DataTable, MetricGrid, SectionView } from "@/components/admin/ui";
import { getDeployments } from "@/lib/admin/overview";
import { AdminDenied, adminPageContext } from "@/lib/admin/page-guard";

export const metadata = { title: "النشر — ZOOKA-AI" };

export default async function DeploymentsPage() {
  const admin = await adminPageContext();
  if (!admin) {
    return <AdminDenied />;
  }
  const data = await getDeployments(admin.organizationId);
  const lang = admin.lang;

  return (
    <SectionView
      description={
        lang === "ar"
          ? "ما سجّلته المنصة من نشرات. حالة Vercel الحيّة تُقرأ من لوحة Vercel نفسها، ولا تُخترع هنا."
          : "What the platform recorded. Live Vercel state is read from Vercel itself and is not invented here."
      }
      lang={lang}
      title={lang === "ar" ? "النشر" : "Deployments"}
    >
      <MetricGrid lang={lang} metrics={data.metrics} />
      {data.tables.map((table) => (
        <DataTable key={table.key} lang={lang} table={table} />
      ))}
    </SectionView>
  );
}
