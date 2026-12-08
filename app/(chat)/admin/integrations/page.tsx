import { AdminDenied, adminPageContext } from "@/lib/admin/page-guard";
import { getIntegrations } from "@/lib/admin/sections";
import { DataTable, MetricGrid, SectionView } from "@/components/admin/ui";
import { integrationDbPhases } from "@/lib/integrations/db-phase";

export const metadata = { title: "التكاملات — ZOOKA-AI" };

export default async function IntegrationsPage() {
  const admin = await adminPageContext();
  if (!admin) return <AdminDenied />;
  const runDb = integrationDbPhases({ organizationId: admin.organizationId, userId: admin.userId });
  const data = await getIntegrations(admin.organizationId, admin.userId, runDb);
  const lang = admin.lang;

  return (
    <SectionView
      lang={lang}
      title={lang === "ar" ? "التكاملات" : "Integrations"}
      description={
        lang === "ar"
          ? "حالة الموصلات التي ربطتها بحسابك: متصل، منقطع، أو به خطأ. لا تُعرض هنا حسابات أعضاء مساحة العمل الآخرين."
          : "The state of connectors linked to your account: connected, disconnected or errored. Other workspace members’ accounts are not shown here."
      }
    >
      <MetricGrid metrics={data.metrics} lang={lang} />
      {data.tables.map((table) => (
        <DataTable key={table.key} table={table} lang={lang} />
      ))}
    </SectionView>
  );
}
