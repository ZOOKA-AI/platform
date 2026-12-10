import { SectionView } from "@/components/admin/ui";
import { AgentBrowserDock } from "@/components/agent-browser-dock";
import { AgentCommandConsole } from "@/components/agent-command-console";
import { AgentConsole } from "@/components/agent-console";
import { getBilling } from "@/lib/admin/sections";
import type { Lang } from "@/lib/i18n";

const PLAN_LIMITS: Record<string, number> = {
  free: 30,
  starter: 100,
  pro: 500,
  business: 2000,
};

/** Used after the page resolves the signed-in workspace and platform role. */
export async function AdminAgentWorkbench({
  lang,
  organizationId,
  title,
}: {
  lang: Lang;
  organizationId: string;
  title: string;
}) {
  const billing = await getBilling(organizationId);
  const limit = PLAN_LIMITS[billing.plan] ?? PLAN_LIMITS.free;

  return (
    <SectionView
      description={
        lang === "ar"
          ? "استخدم المحادثة للعمل مع زوكا، ولوحة الأوامر لتنفيذ إجراء مباشر وعرض نتيجته."
          : "Use chat to work with ZOOKA and the command panel to run an action and see its result."
      }
      lang={lang}
      title={title}
    >
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="rounded-xl border border-white/10 bg-[#070d18] p-3">
          <AgentConsole
            limit={limit}
            plan={billing.plan}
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
