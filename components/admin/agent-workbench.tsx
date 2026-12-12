import Link from "next/link";

import { SectionView } from "@/components/admin/ui";
import { AgentBrowserDock } from "@/components/agent-browser-dock";
import { AgentCommandConsole } from "@/components/agent-command-console";
import { AgentConsole } from "@/components/agent-console";
import { getBilling } from "@/lib/admin/sections";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import type { Lang } from "@/lib/i18n";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { workspacePlans } from "@/lib/saas/plans";

/** Used after the page resolves the signed-in workspace and platform role. */
export async function AdminAgentWorkbench({
  lang,
  organizationId,
  title,
  userId,
}: {
  lang: Lang;
  organizationId: string;
  title: string;
  userId: string;
}) {
  // Match the entitlement source and plan limits used by /api/agent.
  // Subscription rows alone do not describe owner-testing or launch grants.
  const phase = <T,>(work: () => Promise<T>) =>
    runInTenantPhase({ organizationId, userId }, work);
  // The entitlement helper ends its DB phase before any Stripe reconciliation.
  const entitlements = await getWorkspaceEntitlements(organizationId, phase);
  // Read the actual usage, not limit minus a clamped remaining allowance.
  const billing = await phase(() => getBilling(organizationId));
  const plan = workspacePlans[entitlements.plan] ?? workspacePlans.free;

  return (
    <SectionView
      description={
        lang === "ar"
          ? "المحادثة التنفيذية هنا تتصل بالوكيل عبر n8n. لوحة الأوامر تنفّذ الإجراءات المسجّلة. للأدوات المتاحة في المحادثة الرئيسية، افتحها وفعّل وضع الوكيل."
          : "The executive chat here uses the n8n agent bridge. The command panel runs registered actions. To use the tools in the main chat, open it and enable Agent mode."
      }
      lang={lang}
      title={title}
    >
      <Link
        className="mb-3 inline-flex min-h-11 items-center rounded-lg border border-white/10 px-4 text-sm font-medium text-white"
        href="/"
      >
        {lang === "ar" ? "فتح المحادثة الرئيسية" : "Open main chat"}
      </Link>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="rounded-xl border border-white/10 bg-[#070d18] p-3">
          <AgentConsole
            limit={plan.monthlyAgentRuns}
            plan={plan.name}
            used={billing.agentRuns}
          />
        </div>
        <div className="min-w-0 rounded-xl border border-white/10 bg-white/[0.03] p-3">
          <AgentCommandConsole />
        </div>
      </div>
      <AgentBrowserDock />
    </SectionView>
  );
}
