import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  acceptWorkspaceInvitation,
  changeWorkspaceMemberRole,
  inviteWorkspaceMember,
  renameWorkspace,
  sendWorkspaceInvitation,
  switchWorkspace,
} from "@/app/(chat)/workspace/actions";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  getWorkspaceInvitations,
  getWorkspaceMembers,
  getWorkspacesForUser,
} from "@/lib/db/queries";
import { withTenantPage } from "@/lib/db/request-tenant";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import {
  invitationConsentRequired,
  invitationMailEnabled,
  reviewInvitation,
} from "@/lib/workspace/invitation-mail";
import { displayWorkspaceName } from "@/lib/workspace-name";

async function WorkspacePageImpl({
  searchParams,
}: {
  searchParams: Promise<{ workspaceAction?: string; invite?: string }>;
}) {
  const params = await searchParams;
  const receipt = z.string().uuid().safeParse(params.invite);
  const context = await getWorkspaceContext();
  if (!context) {
    redirect(
      receipt.success
        ? `/login?callbackUrl=${encodeURIComponent(`/workspace?invite=${receipt.data}`)}`
        : "/login"
    );
  }

  const canManage = context.role === "owner" || context.role === "admin";
  const enabled = context.user.type === "regular" && invitationMailEnabled();
  const incoming =
    enabled && receipt.success
      ? await reviewInvitation(context.user.id, receipt.data).catch(() => null)
      : null;
  const [members, invitations, workspaces] = await Promise.all([
    getWorkspaceMembers(context.organizationId),
    canManage ? getWorkspaceInvitations(context.organizationId) : [],
    getWorkspacesForUser(context.user.id),
  ]);
  const staleSelection = params.workspaceAction === "selection-changed";
  const lang = await getLang();
  const workspaceName = displayWorkspaceName(context.workspace.name, lang);
  const ar = lang === "ar";
  const t = (arabic: string, english: string) => (ar ? arabic : english);
  const roleLabel = (role: string) =>
    role === "owner"
      ? t("المالك", "Owner")
      : role === "admin"
        ? t("مدير", "Admin")
        : t("عضو", "Member");
  const buttonClass =
    "rounded-full bg-primary px-4 py-2 font-semibold text-primary-foreground text-sm shadow-sm transition-colors hover:bg-primary/90";

  return (
    <main
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6"
      dir={dirOf(lang)}
      style={{ fontFamily: fontOf(lang) }}
    >
      <header className="flex items-center justify-between">
        <div>
          <p className="text-muted-foreground text-sm">
            {t("مساحة العمل الحالية", "Current workspace")}
          </p>
          <h1 className="text-2xl font-semibold">{workspaceName}</h1>
        </div>
        <nav className="flex flex-wrap gap-3">
          <Link className="text-sm underline" href="/workspace/billing">
            {t("الباقة والاستخدام", "Plan and usage")}
          </Link>
          <Link className="text-sm underline" href="/workspace/billing/credits">
            {t("شحن الرصيد", "Credit top-up")}
          </Link>
        </nav>
      </header>

      {incoming && receipt.success ? (
        <section className="rounded-xl border p-4">
          <h2>{t("دعوة إلى مساحة عمل", "Workspace invitation")}</h2>
          <p className="my-3">
            <bdi>{incoming.name}</bdi> · {roleLabel(incoming.role)}
          </p>
          <form action={acceptWorkspaceInvitation}>
            <input name="receipt" type="hidden" value={receipt.data} />
            <button className={buttonClass} type="submit">
              {t("قبول الدعوة والانضمام", "Accept and join")}
            </button>
          </form>
        </section>
      ) : receipt.success || params.workspaceAction === "unavailable" ? (
        <p role="alert">
          {t(
            "الدعوة غير متاحة. تأكد من تسجيل الدخول بالبريد المدعو وتأكيده ومن صلاحية الدعوة.",
            "Invitation unavailable. Sign in with the verified invited address and check the expiry."
          )}
        </p>
      ) : null}
      {params.workspaceAction === "submitted" && (
        <p role="status">
          {t(
            "قبلت خدمة البريد طلب الإرسال. يتطلب وصول الرسالة تأكيد المستلم.",
            "The mail relay accepted the request. Delivery requires recipient confirmation."
          )}
        </p>
      )}
      {params.workspaceAction === "joined" && (
        <p role="status">
          {t(
            "يمكنك الآن اختيار المساحة من القائمة.",
            "You can now select the workspace."
          )}
        </p>
      )}
      {params.workspaceAction === "unchanged" && (
        <p role="status">
          {t(
            "لم يُرسل طلب جديد. راجع صلاحية الدعوة وسجل الإرسال السابق.",
            "No new send. Check invitation validity and prior dispatch."
          )}
        </p>
      )}
      {params.workspaceAction === "unconfirmed" && (
        <p role="alert">
          {t(
            "تعذر تأكيد الإرسال. راجع سجل البريد قبل أي دعوة جديدة.",
            "Send unconfirmed. Review the mail log before creating another invitation."
          )}
        </p>
      )}
      {staleSelection && (
        <p className="rounded-lg border p-3 text-sm" role="alert">
          {t(
            "لم يُحفظ التغيير. تأكد من مساحة العمل الحالية ثم أعد المحاولة.",
            "Change not saved. Confirm the current workspace and try again."
          )}
        </p>
      )}

      {(workspaces.length > 1 || staleSelection) && (
        <form action={switchWorkspace} className="flex items-center gap-3">
          <label className="text-sm" htmlFor="organizationId">
            {staleSelection
              ? t("تأكيد مساحة العمل", "Confirm workspace")
              : t("تبديل مساحة العمل", "Switch workspace")}
          </label>
          <select
            className="bg-background rounded-md border px-3 py-2 text-sm"
            defaultValue={context.organizationId}
            id="organizationId"
            name="organizationId"
          >
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {displayWorkspaceName(workspace.name, lang)}
              </option>
            ))}
          </select>
          <button className={buttonClass} type="submit">
            {staleSelection ? t("تأكيد", "Confirm") : t("تبديل", "Switch")}
          </button>
        </form>
      )}

      <section className="flex flex-col gap-4 rounded-lg border p-5">
        <h2 className="text-lg font-semibold">
          {t("إعدادات مساحة العمل", "Workspace settings")}
        </h2>
        {canManage ? (
          <form action={renameWorkspace} className="flex flex-col gap-3">
            <input
              name="displayedOrganizationId"
              type="hidden"
              value={context.organizationId}
            />
            <label className="flex flex-col gap-1 text-sm" htmlFor="name">
              {t("اسم مساحة العمل", "Workspace name")}
              <input
                className="bg-background rounded-md border px-3 py-2"
                defaultValue={workspaceName}
                id="name"
                maxLength={80}
                minLength={2}
                name="name"
                required
              />
            </label>
            <button className={`w-fit ${buttonClass}`} type="submit">
              {t("حفظ الاسم", "Save name")}
            </button>
          </form>
        ) : (
          <p className="text-sm">{workspaceName}</p>
        )}
      </section>

      <section className="flex flex-col gap-4 rounded-lg border p-5">
        <h2 className="text-lg font-semibold">
          {t("الأعضاء", "Members")} ({members.length})
        </h2>
        <ul className="flex flex-col divide-y">
          {members.map((member) => (
            <li
              className="flex items-center justify-between gap-4 py-3 text-sm"
              key={member.userId}
            >
              <span>{member.email}</span>
              {canManage && member.role !== "owner" ? (
                <form action={changeWorkspaceMemberRole} className="flex gap-2">
                  <input
                    name="displayedOrganizationId"
                    type="hidden"
                    value={context.organizationId}
                  />
                  <input name="userId" type="hidden" value={member.userId} />
                  <select
                    aria-label={`${t("دور", "Role for")} ${member.email}`}
                    className="bg-background rounded-md border px-2 py-1"
                    defaultValue={member.role}
                    name="role"
                  >
                    <option value="member">{t("عضو", "Member")}</option>
                    <option value="admin">{t("مدير", "Admin")}</option>
                  </select>
                  <button
                    className="rounded-full border px-3 py-1 font-medium"
                    type="submit"
                  >
                    {t("تحديث", "Update")}
                  </button>
                </form>
              ) : (
                <span className="text-muted-foreground">
                  {roleLabel(member.role)}
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>

      {canManage && (
        <section className="flex flex-col gap-4 rounded-lg border p-5">
          <h2 className="text-lg font-semibold">
            {t("دعوة عضو", "Invite a member")}
          </h2>
          <form action={inviteWorkspaceMember} className="flex flex-wrap gap-3">
            <input
              name="displayedOrganizationId"
              type="hidden"
              value={context.organizationId}
            />
            <input
              className="bg-background min-w-52 flex-1 rounded-md border px-3 py-2 text-sm"
              name="email"
              placeholder="name@example.com"
              required
              type="email"
            />
            <select
              aria-label={t("دور المدعو", "Invitation role")}
              className="bg-background rounded-md border px-3 py-2 text-sm"
              defaultValue="member"
              name="role"
            >
              <option value="member">{t("عضو", "Member")}</option>
              <option value="admin">{t("مدير", "Admin")}</option>
            </select>
            <button className={buttonClass} type="submit">
              {t("إنشاء دعوة", "Create invitation")}
            </button>
          </form>
          <p className="text-muted-foreground text-xs">
            {enabled
              ? t(
                  "تُحفظ الدعوة سبعة أيام. يراجع المالك الدور والبريد قبل الإرسال، ويؤكّد المستلم الانضمام بنفسه.",
                  "Invitations last seven days. The owner reviews the address and role before sending. Recipients confirm membership themselves."
                )
              : invitationConsentRequired()
                ? t(
                    "تُسجَّل الدعوة للمراجعة فقط. خدمة إرسال الدعوات غير متاحة هنا.",
                    "Invitations are saved for review. Delivery is unavailable here."
                  )
                : t(
                    "يُضاف صاحب الحساب الموجود مباشرة. تُسجّل دعوة للعنوان الجديد سبعة أيام. الإرسال والقبول بالبريد غير مفعّلين في هذه البيئة.",
                    "Existing accounts are added directly. New addresses are recorded for seven days. Email delivery and acceptance are disabled in this environment."
                  )}
          </p>
          {invitations.length > 0 && (
            <ul className="flex flex-col divide-y text-sm">
              {invitations.map((invitation) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-3 py-2"
                  key={invitation.id}
                >
                  <bdi className="break-all">{invitation.email}</bdi>
                  {enabled &&
                    context.role === "owner" &&
                    !invitation.acceptedAt &&
                    invitation.expiresAt > new Date() && (
                      <form action={sendWorkspaceInvitation}>
                        <input
                          name="displayedOrganizationId"
                          type="hidden"
                          value={context.organizationId}
                        />
                        <input
                          name="invitationId"
                          type="hidden"
                          value={invitation.id}
                        />
                        <input
                          name="role"
                          type="hidden"
                          value={invitation.role}
                        />
                        <input
                          name="expiresAt"
                          type="hidden"
                          value={invitation.expiresAt.toISOString()}
                        />
                        <button className={buttonClass} type="submit">
                          {t("اعتماد وإرسال بالبريد", "Approve and email")} ·{" "}
                          {roleLabel(invitation.role)}
                        </button>
                      </form>
                    )}
                  <span className="text-muted-foreground">
                    {invitation.acceptedAt
                      ? t("مقبولة", "Accepted")
                      : invitation.expiresAt < new Date()
                        ? t("منتهية", "Expired")
                        : `${t("بانتظار القبول", "Pending")} · ${roleLabel(invitation.role)}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}

// Tenant-scoped render: data read during this page runs inside the caller's tenant.
export default withTenantPage(WorkspacePageImpl);
