type Access = "read" | "full" | "choice";

/** Only the shared Gmail, Drive and Calendar handoff has these scopes and data flows. */
export function googleWorkspaceAccess(
  href: string
): Exclude<Access, "choice"> | null {
  const path = "/api/integrations/google-drive/connect";
  if (href !== path && !href.startsWith(`${path}?`)) {
    return null;
  }
  return new URLSearchParams(href.slice(path.length)).get("access") === "read"
    ? "read"
    : "full";
}

export function GoogleWorkspaceConsentNotice({
  ar,
  access,
}: {
  ar: boolean;
  access: Access;
}) {
  return (
    <div
      className="text-muted-foreground space-y-1 text-start text-sm"
      data-testid="google-workspace-disclosure"
    >
      <p>
        {ar
          ? "تربط حساب Google الخاص بك لاستخدامه من حسابك في زوكا داخل مساحة العمل الحالية. لا يمنح هذا الربط أعضاء آخرين الوصول إلى حساب Google الخاص بك. يمكنك الربط وقراءة البيانات في المحادثة بالخطة المجانية."
          : "Connect your own Google account for use by your ZOOKA account in the current workspace. This connection does not grant other members access to your Google account. Connecting and reading data in Chat are available on Free."}
      </p>
      <p>
        {access === "read"
          ? ar
            ? "يطلب هذا الربط قراءة رسائل Gmail وملفات Google Drive فقط."
            : "This connection requests read-only access to Gmail messages and Google Drive files."
          : ar
            ? "يطلب الربط الكامل صلاحيات قراءة رسائل Gmail وملفات Drive، وإرسال رسائل Gmail، وعرض أحداث تقاويم Google وإنشائها وتعديلها وحذفها."
            : "Full access requests permission to read Gmail messages and Drive files, send Gmail messages, and view, create, edit, and delete Google Calendar events across your calendars."}
        {access === "choice" &&
          (ar
            ? " اختر «قراءة فقط» لمنح قراءة Gmail وDrive فقط."
            : " Choose Read only to grant just Gmail and Drive read access.")}
      </p>
      {access !== "read" && (
        <p>
          {ar
            ? "تتيح أدوات التقويم الحالية في زوكا عرض أحداث تقويمك الأساسي وإنشاء أحداث فيه. تبقى المحادثة للقراءة فقط؛ إرسال البريد أو إنشاء حدث يتطلب وضع الوكيل في خطة مدفوعة والصلاحيات اللازمة وموافقتك على كل إجراء."
            : "ZOOKA’s current Calendar tools list events from your primary calendar and create events there. Chat remains read-only; sending email or creating an event requires Agent mode on a paid plan, the required permissions, and your approval for each action."}
        </p>
      )}
      <p>
        {ar
          ? "قد تُرسل نتائج أدوات Google إلى مزوّد نموذج الذكاء الاصطناعي للإجابة، وقد تبقى في سجل المحادثة بعد فصل الربط."
          : "Google tool results may be sent to the AI model provider to answer a request and may remain in chat history after disconnection."}{" "}
        <a className="underline" href="/privacy">
          {ar ? "سياسة الخصوصية" : "Privacy policy"}
        </a>
      </p>
    </div>
  );
}
