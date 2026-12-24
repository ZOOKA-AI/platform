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
          ? "يمكن لأعضاء مساحة العمل المصرّح لهم استخدام الربط لقراءة رسائل Gmail وملفات Drive من الحساب المرتبط."
          : "Eligible workspace members can use this connection to read Gmail messages and Drive files from the connected account."}{" "}
        {access === "read"
          ? ar
            ? "هذا الربط للقراءة فقط."
            : "This connection is read-only."
          : ar
            ? "يتيح الربط الكامل أيضًا قراءة أحداث التقويم. ويحتاج إرسال كل رسالة أو إنشاء كل حدث إلى موافقة العضو في محادثته."
            : "Full access also allows reading calendar events. Each email sent or event created requires the member’s approval in their own chat."}
        {access === "choice" &&
          (ar
            ? " اختر «قراءة فقط» لمنح قراءة Gmail وDrive فقط."
            : " Choose Read only to grant just Gmail and Drive read access.")}
      </p>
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
