import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AgentSurface,
  agentWorkspace,
} from "@/components/workspace/agent-surface";
import { WorkflowInspector } from "@/components/workspace/workflow-inspector";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { buildN8nAdminOverview } from "@/lib/integrations/n8n/admin-overview";

export default async function AutomationPage() {
  const workspace = await agentWorkspace();
  const { context, ar, canManage } = workspace;
  if (!canManage) {
    redirect("/workspace/home");
  }
  const overview = await buildN8nAdminOverview(
    context.organizationId,
    new Date(),
    integrationDbPhases({
      organizationId: context.organizationId,
      userId: context.user.id,
    }),
    true
  );
  return (
    <AgentSurface
      title={ar ? "مخطط الأتمتة في n8n" : "n8n workflow inspector"}
      workspace={workspace}
    >
      <nav className="flex flex-wrap gap-4 text-sm underline">
        <Link href="/workspace/admin/n8n" prefetch={false}>
          {ar ? "تفاصيل الاتصال" : "Connection details"}
        </Link>
        <Link href="/settings/integrations" prefetch={false}>
          {ar ? "إدارة التكاملات" : "Manage integrations"}
        </Link>
        <Link href="/workspace/schedules" prefetch={false}>
          {ar ? "مجدول زوكا" : "Zooka schedules"}
        </Link>
      </nav>
      {overview.stage === "not_configured" ? (
        <p role="status">
          {ar
            ? "لم يُربط n8n بهذه المساحة."
            : "n8n is not configured for this workspace."}
        </p>
      ) : overview.probeError ? (
        <p role="alert">
          {ar
            ? "تعذّر تأكيد اتصال n8n. راجع إعدادات التكامل."
            : "Could not verify the n8n connection. Check integration settings."}
        </p>
      ) : (
        <WorkflowInspector
          ar={ar}
          available={overview.executionsAvailable === true}
          executions={overview.executions}
          workflows={overview.workflows}
        />
      )}
    </AgentSurface>
  );
}
