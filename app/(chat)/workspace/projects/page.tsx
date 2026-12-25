import { redirect } from "next/navigation";
import { DomainsPanel } from "@/components/domains-panel";
import { ProjectConsole } from "@/components/project-console";
import { SiteEditor } from "@/components/site-editor";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { registrationDefaults } from "@/lib/domains/registration-defaults";
import { domainWriteAccess } from "@/lib/domains/release";
import { sandboxDomain } from "@/lib/domains/sandbox";
import { getLang } from "@/lib/i18n";

export default async function WorkspaceProjectsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }

  // The page decides what to show; the API decides what is allowed.
  const canManage = ["owner", "admin"].includes(String(context.role));
  const scopeKey = JSON.stringify([context.user.id, context.organizationId]);
  const lang = await getLang();
  const preset = registrationDefaults(await searchParams);
  const writes = domainWriteAccess();

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4">
      <header>
        <h1 className="text-lg font-semibold">
          {lang === "ar" ? "المشاريع" : "Projects"}
        </h1>
        <p className="text-sm opacity-70">
          {lang === "ar"
            ? "يجمع المشروع الوكلاء المكلّفين والمهام وأدلة تنفيذها. حذف المشروع يُبقي سجل الأعمال المنفّذة."
            : "A project groups its assigned agents, tasks, and execution evidence. Removing a project preserves the execution history."}
        </p>
      </header>
      {context.role === "owner" ? (
        <SiteEditor lang={lang} publish={writes.hosting} />
      ) : null}
      {canManage ? (
        <DomainsPanel
          dnsWrites={writes.dns}
          initialDomain={preset.domain}
          initialYears={preset.years}
          key={`${preset.domain}:${preset.years}`}
          lang={lang}
          launch={writes.hosting && writes.dns}
          live={writes.orders}
          owner={context.role === "owner"}
          sandbox={
            context.role === "owner"
              ? sandboxDomain(context.organizationId)
              : null
          }
        />
      ) : null}
      <ProjectConsole
        canManage={canManage}
        displayedOrganizationId={context.organizationId}
        key={scopeKey}
        lang={lang}
      />
    </main>
  );
}
