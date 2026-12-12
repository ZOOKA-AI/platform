import Link from "next/link";

import { AdminAgentWorkbench } from "@/components/admin/agent-workbench";
import { AdminDenied, adminPageContext } from "@/lib/admin/page-guard";

export const metadata = { title: "الوكيل الأعلى — ZOOKA-AI" };

export default async function AdminCommandPage() {
  const admin = await adminPageContext();
  if (!admin) {
    return <AdminDenied />;
  }

  const ar = admin.lang === "ar";
  return (
    <>
      {admin.platformRole === "super_admin" && (
        <Link
          className="mb-4 inline-flex min-h-11 items-center rounded-lg border border-white/10 px-4 text-sm font-medium text-white"
          href="/admin/sovereign"
        >
          {ar ? "افتح وكيل زوكا السيادي" : "Open ZOOKA Sovereign Agent"}
        </Link>
      )}
      <AdminAgentWorkbench
        lang={admin.lang}
        organizationId={admin.organizationId}
        userId={admin.userId}
        title={ar ? "الوكيل الأعلى" : "Super admin agent"}
      />
    </>
  );
}
