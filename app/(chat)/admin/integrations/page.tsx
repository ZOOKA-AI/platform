import { DataTable, MetricGrid, SectionView } from "@/components/admin/ui";
import { AdminDenied, adminPageContext } from "@/lib/admin/page-guard";
import { getIntegrations } from "@/lib/admin/sections";
import { integrationDbPhases } from "@/lib/integrations/db-phase";

export const metadata = { title: "التكاملات — ZOOKA-AI" };

export default async function IntegrationsPage() {
  const admin = await adminPageContext();
  if (!admin) {
    return <AdminDenied />;
  }
  const data = await getIntegrations(
    admin.organizationId,
    admin.userId,
    integrationDbPhases({
      organizationId: admin.organizationId,
      userId: admin.userId,
    })
  );
  const lang = admin.lang;

  return (
    <SectionView
      description={
        lang === "ar"
          ? "حالة الموصلات التي ربطتها بحسابك: متصل، منقطع، أو به خطأ. لا تُعرض هنا حسابات أعضاء مساحة العمل الآخرين."
          : "The state of connectors linked to your account: connected, disconnected or errored. Other workspace members’ accounts are not shown here."
      }
      lang={lang}
      title={lang === "ar" ? "التكاملات" : "Integrations"}
    >
      <MetricGrid lang={lang} metrics={data.metrics} />
      {data.tables.map((table) => (
        <DataTable key={table.key} lang={lang} table={table} />
      ))}
    </SectionView>
  );
}
