import Link from "next/link";
import { redirect } from "next/navigation";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { withTenantPage } from "@/lib/db/request-tenant";
import { getLang } from "@/lib/i18n";
import {
  creditsTopupEnabled,
  settleTopupSession,
  type TopupSettlement,
  topupConfigProblem,
  topupTestConfigured,
} from "@/lib/saas/credit-topup";
import { creditBalance } from "@/lib/saas/credits";
import { CreditPackForm } from "./credit-pack-form";

async function CreditPacksPage({
  searchParams,
}: {
  searchParams: Promise<{ topup?: string; session_id?: string }>;
}) {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login?callbackUrl=%2Fworkspace%2Fbilling%2Fcredits");
  }
  const ar = (await getLang()) === "ar";
  const canBuy =
    context.user.type === "regular" &&
    (context.role === "owner" || context.role === "admin");
  const ready = creditsTopupEnabled() && topupTestConfigured();
  if (!ready && creditsTopupEnabled()) {
    console.info(
      JSON.stringify({
        msg: "credits.topup.config",
        problem: topupConfigProblem(),
      })
    );
  }
  const { topup, session_id: sessionId } = await searchParams;
  // Returning from Stripe: confirm with Stripe directly, so credits do not wait on webhook delivery.
  const settlement: TopupSettlement | null =
    ready && canBuy && topup === "success" && sessionId
      ? await settleTopupSession({
          sessionId,
          organizationId: context.organizationId,
        })
      : null;
  if (settlement) {
    console.info(
      JSON.stringify({ msg: "credits.topup.return", status: settlement.status })
    );
  }
  const balance =
    ready && canBuy
      ? await creditBalance(context.organizationId).catch(() => null)
      : null;
  const ledgerUnavailableMessage = ar
    ? "تعذر قراءة رصيد مساحة العمل. شحن الرصيد التجريبي غير متاح حاليًا."
    : "Test credit checkout is unavailable while the workspace balance cannot be read.";
  return (
    <main
      className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-6"
      dir={ar ? "rtl" : "ltr"}
    >
      <Link className="text-sm underline" href="/workspace/billing">
        {ar ? "الباقة والاستخدام" : "Plan and usage"}
      </Link>
      <h1 className="text-2xl font-semibold">
        {ar ? "شحن رصيد مساحة العمل" : "Workspace credit top-up"}
      </h1>
      {ready ? (
        canBuy ? (
          <>
            {topup === "success" &&
              (settlement?.status === "granted" ||
              settlement?.status === "duplicate" ? (
                <p role="status">
                  {ar
                    ? `أكّد Stripe الدفع وأُضيف ${settlement.credits} رصيد اختبار.`
                    : `Stripe confirmed the payment and ${settlement.credits} test credits were added.`}
                </p>
              ) : (
                <p role="status">
                  {ar
                    ? "الاعتماد على تأكيد Stripe. يمكنك مراجعة الرصيد بعد معالجة الإيصال."
                    : "Credit settlement depends on confirmation from Stripe. Check your balance after the receipt is processed."}
                </p>
              ))}
            {topup === "cancelled" && balance !== null && (
              <p role="status">
                {ar
                  ? "رجعت من شاشة الدفع. يمكنك اختيار باقة والمحاولة مجددًا."
                  : "You returned from checkout. Choose a pack to try again."}
              </p>
            )}
            {balance === null ? (
              <p role="status">{ledgerUnavailableMessage}</p>
            ) : (
              <>
                <p>
                  {ar
                    ? "استخدم بيانات دفع Stripe التجريبية فقط. تُسجّل أرصدة الاختبار بعد تأكيد الدفع من Stripe."
                    : "Use Stripe test payment details only. Test credits are recorded after Stripe confirms payment."}
                </p>
                <p>
                  {ar
                    ? `رصيد الاختبار: ${balance}`
                    : `Test balance: ${balance}`}
                </p>
                <CreditPackForm
                  ar={ar}
                  ledgerUnavailableMessage={ledgerUnavailableMessage}
                  organizationId={context.organizationId}
                  userId={context.user.id}
                />
              </>
            )}
          </>
        ) : (
          <p>
            {ar
              ? "يدير مالك مساحة العمل أو مديرها شحن الرصيد."
              : "A workspace owner or admin manages credit top-ups."}
          </p>
        )
      ) : (
        <p>
          {ar
            ? "شراء الرصيد غير متاح في هذه البيئة حاليًا."
            : "Credit purchases are currently unavailable in this environment."}
        </p>
      )}
    </main>
  );
}
export default withTenantPage(CreditPacksPage);
