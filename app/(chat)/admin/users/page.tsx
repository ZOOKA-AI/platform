import { DataTable, MetricGrid, SectionView } from "@/components/admin/ui";
import { AdminDenied, adminPageContext } from "@/lib/admin/page-guard";
import { getUsers } from "@/lib/admin/sections";

export const metadata = { title: "المستخدمون — ZOOKA-AI" };

export default async function UsersPage() {
  const admin = await adminPageContext();
  if (!admin) {
    return <AdminDenied />;
  }
  const data = await getUsers(admin.organizationId);
  const lang = admin.lang;

  return (
    <SectionView
      description={
        lang === "ar"
          ? "أعضاء مساحة العمل هذه فقط. لا تُقرأ مساحة عمل أخرى من هنا."
          : "Members of this workspace only. No other workspace is read from here."
      }
      lang={lang}
      title={lang === "ar" ? "المستخدمون" : "Users"}
    >
      <MetricGrid lang={lang} metrics={data.metrics} />
      {data.tables.map((table) => (
        <DataTable key={table.key} lang={lang} table={table} />
      ))}
    </SectionView>
  );
}
