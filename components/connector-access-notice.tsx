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
    <div className="min-w-0 rounded-xl border bg-muted/30 p-3 text-sm leading-relaxed" data-testid="connector-access-notice">
      <p>
        {ar
          ? "ربط الخدمات المتاحة مشمول في الخطة المجانية بعد تسجيل الدخول. المحادثة تقرأ بياناتها فقط في كل الخطط. تنفيذ الإجراءات عليها يتطلب وضع الوكيل بخطة مدفوعة، ضمن صلاحيات مساحة العمل وحدود الاستخدام."
          : "Available service connections are included on Free after sign-in. Chat only reads their data on every plan. Actions on those services require Agent mode on a paid plan, within workspace permissions and usage limits."}
      </p>
      {showUpgrade && (
        <Link className="mt-2 inline-flex min-h-11 items-center text-primary underline underline-offset-4" href="/pricing">
          {ar ? "ترقية لتشغيل الوكيل" : "Upgrade for Agent actions"}
        </Link>
      )}
    </div>
  );
}
