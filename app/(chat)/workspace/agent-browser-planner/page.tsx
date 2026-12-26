import Link from "next/link";
import { BrowserConsole } from "@/components/browser-console";
import { LaunchConsole } from "@/components/launch-console";
import { LiveBrowser } from "@/components/live-browser";
import {
  AgentSurface,
  agentWorkspace,
} from "@/components/workspace/agent-surface";

export default async function PlannerPage() {
  const workspace = await agentWorkspace();
  const { ar, canManage, context } = workspace;
  return (
    <AgentSurface
      title={ar ? "متصفح الوكيل وخطة العمل" : "Agent browser & business plan"}
      workspace={workspace}
    >
      <nav className="flex flex-wrap gap-2 text-sm">
        <a className="rounded-xl border p-3" href="#plan">
          {ar ? "خطة العمل" : "Business plan"}
        </a>
        <a className="rounded-xl border p-3" href="#browser">
          {ar ? "المتصفح" : "Browser"}
        </a>
        <Link
          className="rounded-xl border p-3"
          href="/workspace/commander"
          prefetch={false}
        >
          {ar ? "مراجعة المهام والموافقات" : "Review tasks and approvals"}
        </Link>
        <Link
          className="rounded-xl border p-3"
          href="/workspace/documents"
          prefetch={false}
        >
          {ar ? "مستندات المساحة" : "Workspace documents"}
        </Link>
      </nav>
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="min-w-0 scroll-mt-16" id="browser">
          <BrowserConsole
            canManage={canManage}
            displayedOrganizationId={context.organizationId}
            initialUrl=""
          />
          <details className="mt-4 rounded-xl border p-3">
            <summary className="cursor-pointer py-2">
              {ar ? "تصفّح يدوي داخل الموقع" : "Browse manually within Zooka"}
            </summary>
            <LiveBrowser />
          </details>
        </section>
        <section
          className="min-w-0 scroll-mt-16 rounded-2xl border p-4"
          id="plan"
        >
          <h2 className="mb-3 font-semibold">
            {ar ? "خطط إطلاق النشاط" : "Business launch plans"}
          </h2>
          <LaunchConsole
            canManage={canManage}
            displayedOrganizationId={context.organizationId}
            lang={workspace.lang}
          />
        </section>
      </div>
    </AgentSurface>
  );
}
