import { redirect } from "next/navigation";

import { AdminBottomNav } from "@/components/admin/admin-bottom-nav";
import { AdminNav } from "@/components/admin/admin-nav";
import { requirePlatformRole } from "@/lib/auth/platform-role";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { getLang } from "@/lib/i18n";

/**
 * The admin command center's gate.
 *
 * Fail-closed by construction: no session goes to the login page, and any role below admin is refused
 * here, before a single page below this layout runs its queries. Each page also re-checks the role, so
 * a future route added without this layout cannot quietly inherit access.
 */
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }

  const lang = await getLang();
  // A platform grant, not a workspace role: every sign-up owns a workspace.
  const admin = await requirePlatformRole("admin", "admin.layout");
  const allowed = Boolean(admin && admin.userId === context.user.id);

  if (!allowed) {
    return (
      <main className="mx-auto w-full max-w-2xl p-6">
        <div
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200"
          role="alert"
        >
          <p className="font-medium">
            {lang === "ar"
              ? "هذه اللوحة لإدارة المنصة فقط."
              : "This command center is for platform administrators only."}
          </p>
          <p className="mt-1 text-xs text-rose-200/80">
            {lang === "ar"
              ? "ملكية مساحة عمل لا تمنح الوصول. إعدادات مساحة عملك في /workspace. لم تُقرأ أي بيانات إدارية."
              : "Owning a workspace does not grant access. Your workspace settings are under /workspace. No admin data was read."}
          </p>
        </div>
      </main>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <header className="shrink-0 border-b border-white/10 bg-[#070d18] p-3 lg:hidden">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 px-1">
          <p className="text-sm font-semibold text-white">
            {lang === "ar" ? "مركز قيادة ZOOKA-AI" : "ZOOKA-AI command center"}
          </p>
          <p className="font-mono text-[10px] text-white/40" dir="ltr">
            /admin · {admin?.role}
          </p>
        </div>
        <AdminNav lang={lang} mobile />
      </header>
      <aside className="hidden shrink-0 border-b border-white/10 bg-[#070d18] p-3 lg:sticky lg:top-0 lg:block lg:h-dvh lg:w-60 lg:overflow-y-auto lg:border-e lg:border-b-0">
        <div className="mb-4 px-2">
          <p className="text-sm font-semibold text-white">
            {lang === "ar" ? "مركز قيادة ZOOKA-AI" : "ZOOKA-AI command center"}
          </p>
          <p className="font-mono text-[10px] text-white/40" dir="ltr">
            /admin · {admin?.role}
          </p>
        </div>
        <AdminNav lang={lang} />
      </aside>
      <main className="min-w-0 flex-1 bg-[#0b1220] p-4 pb-24 lg:p-6 lg:pb-6">
        {children}
      </main>
      <AdminBottomNav lang={lang} />
    </div>
  );
}
