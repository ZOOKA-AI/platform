import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { getLang } from "@/lib/i18n";
import { displayWorkspaceName } from "@/lib/workspace-name";

export async function agentWorkspace() {
  const [context, lang] = await Promise.all([getWorkspaceContext(), getLang()]);
  if (!context || context.user.type !== "regular") {
    redirect("/login");
  }
  const canManage = context.role === "owner" || context.role === "admin";
  const key = JSON.stringify([context.user.id, context.organizationId]);
  const ar = lang === "ar";
  return { context, lang, ar, canManage, key };
}

export function AgentSurface({
  workspace,
  title,
  children,
}: {
  workspace: Awaited<ReturnType<typeof agentWorkspace>>;
  title: string;
  children: ReactNode;
}) {
  const { context, ar, lang, key } = workspace;
  return (
    <div
      className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-4 p-3 pb-24 sm:p-6"
      dir={ar ? "rtl" : "ltr"}
      key={key}
      lang={lang}
    >
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-sky-800/50 bg-linear-to-bl from-[#182d51] via-[#0e1e39] to-[#121d38] p-5 text-white">
        <div className="min-w-0">
          <span className="text-xs tracking-wider text-cyan-200" dir="ltr">
            ZOOKA / SUPER AGENT
          </span>
          <h1 className="my-1 text-xl font-semibold">{title}</h1>
          <p className="truncate text-sm text-blue-200" dir="auto">
            {displayWorkspaceName(context.workspace.name, lang)}
          </p>
        </div>
        <nav className="flex flex-wrap gap-2 text-sm">
          <Link
            className="rounded-xl border border-white/20 p-3 hover:bg-white/10"
            href="/workspace/home#super-agent"
            prefetch={false}
          >
            {ar ? "أدوات المساحة" : "Workspace tools"}
          </Link>
          <Link
            className="rounded-xl bg-cyan-200 p-3 font-medium text-slate-950 hover:bg-cyan-100"
            href="/?mode=work"
            prefetch={false}
          >
            {ar ? "ابدأ مهمة" : "Start task"}
          </Link>
        </nav>
      </header>
      {children}
    </div>
  );
}
