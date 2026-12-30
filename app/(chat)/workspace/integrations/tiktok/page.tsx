import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TiktokConnectionPanel } from "@/components/tiktok-connection-panel";
import { safeReturnPath } from "@/lib/agent/connector-status";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { getLang } from "@/lib/i18n";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import {
  isTiktokConfigured,
  TIKTOK_SCOPES,
  tiktokRedirectUri,
} from "@/lib/integrations/tiktok/config";
import {
  getTiktokConnectionView,
  isTiktokStorageKeyPresent,
  listUploads,
} from "@/lib/integrations/tiktok/store";
import { TIKTOK_MAX_UPLOAD_BYTES } from "@/lib/integrations/tiktok/validate";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";

export const metadata: Metadata = {
  title: "TikTok — ZOOKA-AI",
};

export default async function TiktokIntegrationPage({
  searchParams,
}: {
  searchParams: Promise<{
    connected?: string;
    error?: string;
    account?: string;
    returnTo?: string;
  }>;
}) {
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    redirect("/login");
  }
  const params = await searchParams;
  const canUploadVideos = ["owner", "admin"].includes(context.role);
  const lang = await getLang();
  const runDb = integrationDbPhases({
    organizationId: context.organizationId,
    userId: context.user.id,
  });
  const entitlements = await getWorkspaceEntitlements(
    context.organizationId,
    runDb
  );

  const [connection, uploads] = await runDb(() =>
    Promise.all([
      getTiktokConnectionView(context.organizationId, context.user.id),
      listUploads(context.organizationId, context.user.id, 10),
    ])
  );
  const configured = isTiktokConfigured() && isTiktokStorageKeyPresent();

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-lg font-semibold">تيك توك · TikTok</h1>
        <p className="text-sm opacity-70">
          اربط حسابك أنت، وارفع الفيديو إلى صندوقك أنت. لا ينشر زوكا-أي شيئًا
          بنفسه، والنشر يكتمل بيدك داخل تيك توك.
        </p>
        <p className="text-xs opacity-60" dir="ltr">
          Per-creator OAuth · scopes: {TIKTOK_SCOPES.join(", ")} · cap{" "}
          {Math.round(TIKTOK_MAX_UPLOAD_BYTES / (1024 * 1024))}MB per upload
        </p>
      </header>

      <TiktokConnectionPanel
        canManage={true}
        canUploadVideos={canUploadVideos}
        configured={configured}
        connection={connection}
        flash={{
          connected: params.connected === "1" && connection.connected,
          account: connection.displayName,
          error: params.error ?? null,
        }}
        hasPaidPlan={entitlements.isPaid}
        lang={lang}
        redirectUri={tiktokRedirectUri()}
        returnTo={safeReturnPath(params.returnTo ?? null)}
        uploads={uploads}
      />

      <section className="rounded-lg border border-white/10 bg-white/[0.03] p-4 text-xs leading-6 opacity-80">
        <p className="font-medium opacity-100">حدود هذا الربط، بصراحة:</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            الرفع يضع الفيديو في صندوق حسابك (inbox draft) عبر{" "}
            <code dir="ltr">video.upload</code>. لا نطلب{" "}
            <code dir="ltr">video.publish</code> لأن لا ميزة لدينا تنشر مباشرة.
          </li>
          <li>
            لا يُخزَّن أي توكن بصورة نصية: التخزين مشفّر AES-256-GCM، والقراءة تُفكّ
            في الذاكرة فقط، والتوكن لا يظهر في أي استجابة.
          </li>
          <li>
            كل ربط مرتبط بالمستخدم نفسه: زميلك في المساحة لا يرى حسابك ولا
            يستخدم توكنك.
          </li>
        </ul>
      </section>
    </main>
  );
}
