import { DataTable, MetricGrid, SectionView } from "@/components/admin/ui";
import { AdminDenied, adminPageContext } from "@/lib/admin/page-guard";
import { getAgents } from "@/lib/admin/sections";

export const metadata = { title: "الوكلاء — ZOOKA-AI" };

export default async function AgentsPage() {
  const admin = await adminPageContext();
  if (!admin) {
    return <AdminDenied />;
  }
  const data = await getAgents(admin.organizationId);
  const lang = admin.lang;

  return (
    <SectionView
      description={
        lang === "ar"
          ? "هويات الوكلاء المسجّلة وحالتها، وتنفيذاتها الجارية. القائمة فارغة تعني لا وكيل مسجّل، لا أن الوكيل يعمل."
          : "Registered agent identities and their state, plus running executions. An empty list means no registered agent, not a working one."
      }
      lang={lang}
      title={lang === "ar" ? "الوكلاء" : "Agents"}
    >
      <MetricGrid lang={lang} metrics={data.metrics} />
      {data.tables.map((table) => (
        <DataTable key={table.key} lang={lang} table={table} />
      ))}
    </SectionView>
  );
}
