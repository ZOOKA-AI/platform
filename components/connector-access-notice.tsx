import Link from "next/link";

export function ConnectorAccessNotice({
  lang,
  showUpgrade = false,
}: {
  lang: "ar" | "en";
  showUpgrade?: boolean;
}) {
  const ar = lang === "ar";

  return (
    <div
      className="bg-muted/30 min-w-0 rounded-xl border p-3 text-sm leading-relaxed"
      data-testid="connector-access-notice"
    >
      <p>
        {ar
          ? "اربط حساباتك أنت؛ لا يستخدم زوكا حساباته أو حسابات زملائك نيابةً عنك. الربط مشمول في الخطة المجانية بعد تسجيل الدخول. المحادثة تقرأ بياناتها فقط في كل الخطط. تنفيذ الإجراءات عليها يتطلب وضع الوكيل بخطة مدفوعة، ضمن صلاحياتك وحدود الاستخدام والموافقات المطلوبة."
          : "Connect your own accounts; Zooka does not use its accounts or other members’ accounts on your behalf. Connections are included on Free after sign-in. Chat only reads their data on every plan. Actions require Agent mode on a paid plan, within your permissions, usage limits and required approvals."}
      </p>
      <p className="mt-2">
        {ar
          ? "لكل مستخدم اتصال مستقل بحساباته. إذا لم يظهر اتصال سابق هنا، أعد ربطه من حسابك لمتابعة استخدامه."
          : "Each user connects their own accounts. If a previous connection is missing here, connect it again from your account to continue."}
      </p>
      {showUpgrade && (
        <Link
          className="text-primary mt-2 inline-flex min-h-11 items-center underline underline-offset-4"
          href="/pricing"
        >
          {ar ? "ترقية لتشغيل الوكيل" : "Upgrade for Agent actions"}
        </Link>
      )}
    </div>
  );
}
