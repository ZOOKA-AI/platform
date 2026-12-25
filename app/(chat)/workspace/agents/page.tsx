import { redirect } from "next/navigation";

import { AgentManager } from "@/components/agent-manager";
import { WorkspaceQrCenter } from "@/components/qr/workspace-qr-center";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { getLang } from "@/lib/i18n";

export default async function WorkspaceAgentsPage() {
  const [context, lang] = await Promise.all([getWorkspaceContext(), getLang()]);
  if (!context) {
    redirect("/login");
  }

  const canManage = ["owner", "admin"].includes(String(context.role));
  const scopeKey = JSON.stringify([context.user.id, context.organizationId]);

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      <header dir={lang === "ar" ? "rtl" : "ltr"}>
        <h1 className="text-lg font-semibold">
          {lang === "ar" ? "الوكلاء" : "Agents"}
        </h1>
        <p className="text-sm opacity-70">
          {lang === "ar"
            ? "كل وكيل بيشتغل بالأدوات اللي تديهاله بس. الحذف والرسائل باسمك والصرف بيستنوا موافقتك."
            : "Each agent uses only the tools you give it. Deletes, messages in your name and spending wait for your approval."}
        </p>
      </header>
      <WorkspaceQrCenter key={scopeKey} lang={lang} />
      <AgentManager
        canManage={canManage}
        displayedOrganizationId={context.organizationId}
        key={scopeKey}
        lang={lang}
      />
    </main>
  );
}
