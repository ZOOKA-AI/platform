import { DataTable, MetricGrid, SectionView } from "@/components/admin/ui";
import { LiveBrowser } from "@/components/live-browser";
import { AdminDenied, adminPageContext } from "@/lib/admin/page-guard";
import { getBrowserSessions } from "@/lib/admin/sections";

export const metadata = { title: "المتصفح — ZOOKA-AI" };

export default async function AdminBrowserPage() {
  const admin = await adminPageContext();
  if (!admin) {
    return <AdminDenied />;
  }
  const data = await getBrowserSessions(admin.organizationId, admin.userId);
  const lang = admin.lang;

  return (
    <SectionView
      description={
        lang === "ar"
          ? "عرض مباشر داخل لوحة القيادة، وجلسات الوكيل المسجّلة. الموقع الذي يمنع الإطار يُفتح في متصفح الوكيل من الخادم."
          : "A live view inside the command center, plus the recorded agent sessions. A site that refuses framing opens in the server-side agent browser."
      }
      lang={lang}
      title={lang === "ar" ? "المتصفح" : "Browser"}
    >
      <MetricGrid lang={lang} metrics={data.metrics} />
      <div className="h-[70vh]">
        <LiveBrowser fillHeight />
      </div>
      {data.tables.map((table) => (
        <DataTable key={table.key} lang={lang} table={table} />
      ))}
    </SectionView>
  );
}
