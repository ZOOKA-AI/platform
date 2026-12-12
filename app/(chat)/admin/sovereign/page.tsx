import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AdminAgentWorkbench } from "@/components/admin/agent-workbench";
import { adminPageContext } from "@/lib/admin/page-guard";
import { isFounderAgentPrincipal } from "@/lib/auth/platform-role-policy";

export const metadata: Metadata = {
  title: "ZOOKA Sovereign Agent",
  robots: { index: false, follow: false },
};

export default async function SovereignAgentPage() {
  const owner = await adminPageContext("super_admin");
  if (!owner) {
    notFound();
  }

  const ar = owner.lang === "ar";
  const founderVerified = isFounderAgentPrincipal(
    { ...owner, workspaceRole: owner.role },
    process.env.ZOOKA_FOUNDER_USER_ID,
    process.env.ZOOKA_FOUNDER_WORKSPACE_ID,
  );
  return (
    <>
      {founderVerified && (
        <Link
          className="mb-4 inline-flex min-h-11 items-center rounded-lg border border-white/10 px-4 text-sm font-medium text-white"
          href="/?mode=work"
        >
          {ar ? "افتح محادثة العمل الهندسي" : "Open engineering chat"}
        </Link>
      )}
      <AdminAgentWorkbench
        lang={owner.lang}
        organizationId={owner.organizationId}
        userId={owner.userId}
        title={ar ? "وكيل زوكا السيادي" : "ZOOKA Sovereign Agent"}
      />
      <Link
        className="mt-4 inline-flex min-h-11 items-center rounded-lg border border-white/10 px-4 text-sm font-medium text-white"
        href="/workspace/commander"
      >
        {ar ? "سجل تنفيذ المهام" : "Task execution history"}
      </Link>
    </>
  );
}
