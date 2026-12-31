import { googleWorkspaceHandoffProfile } from "@/lib/integrations/google-drive/consent-profile";

type Access = "read" | "full" | "choice";

const workspaceConnectPath = "/api/integrations/google-drive/connect";

/** Recognize this endpoint even when its consent selection is invalid. */
export function isGoogleWorkspaceHandoff(href: string): boolean {
  return (
    href === workspaceConnectPath ||
    href.startsWith(`${workspaceConnectPath}?`) ||
    href.startsWith(`${workspaceConnectPath}#`)
  );
}

/** Only valid Workspace OAuth handoffs have these scopes and data flows. */
export function googleWorkspaceAccess(
  href: string
): Exclude<Access, "choice"> | null {
  switch (googleWorkspaceHandoffProfile(href)) {
    case "drive":
    case "gmail-read":
    case "workspace-read":
      return "read";
    case "calendar":
    case "gmail":
    case "workspace":
      return "full";
    default:
      return null;
  }
}

export function googleWorkspaceProvider(href: string) {
  switch (googleWorkspaceHandoffProfile(href)) {
    case "gmail":
    case "gmail-read":
      return "gmail";
    case "drive":
      return "google_drive";
    case "calendar":
      return "google_calendar";
    default:
      return null;
  }
}

function describeGrant(
  provider: string | null | undefined,
  access: Access,
  ar: boolean
) {
  if (provider === "google_drive") {
    return ar
      ? "يطلب الربط قراءة ملفات Google Drive فقط."
      : "This connection requests read-only access to Google Drive files.";
  }
  if (provider === "google_calendar") {
    return ar
      ? "يطلب الربط عرض أحداث تقاويم Google وإنشاءها وتعديلها وحذفها."
      : "This connection requests permission to view, create, edit, and delete Google Calendar events across your calendars.";
  }
  if (provider === "gmail") {
    if (access === "read") {
      return ar
        ? "يطلب الربط قراءة رسائل Gmail فقط."
        : "This connection requests read-only access to Gmail messages.";
    }
    return ar
      ? "يمكنك اختيار قراءة رسائل Gmail فقط، أو قراءة الرسائل وإرسالها."
      : "Choose read-only access to Gmail messages, or permission to read and send Gmail messages.";
  }
  if (access === "read") {
    return ar
      ? "يطلب هذا الربط قراءة رسائل Gmail وملفات Google Drive فقط."
      : "This connection requests read-only access to Gmail messages and Google Drive files.";
  }
  return ar
    ? "يطلب الربط الكامل صلاحيات قراءة رسائل Gmail وملفات Drive، وإرسال رسائل Gmail، وعرض أحداث تقاويم Google وإنشائها وتعديلها وحذفها."
    : "Full access requests permission to read Gmail messages and Drive files, send Gmail messages, and view, create, edit, and delete Google Calendar events across your calendars.";
}

export function GoogleWorkspaceConsentNotice({
  ar,
  access,
  provider,
}: {
  ar: boolean;
  access: Access;
  provider?: string | null;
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
        {describeGrant(provider, access, ar)}
        {!provider &&
          access === "choice" &&
          (ar
            ? " اختر «قراءة فقط» لمنح قراءة Gmail وDrive فقط."
            : " Choose Read only to grant just Gmail and Drive read access.")}
      </p>
      {provider && (
        <p>
          {ar
            ? "تستبدل الموافقة الجديدة صلاحيات اتصال Google المحفوظ لحسابك في مساحة العمل هذه. لربط عدة خدمات معًا، استخدم خيار الخدمات المتعددة في الإعدادات."
            : "New consent replaces the Google permissions saved for your account in this workspace. To connect several services together, use the multiple-services option in settings."}
        </p>
      )}
      {provider === "gmail" && access !== "read" && (
        <p>
          {ar
            ? "إرسال البريد يتطلب وضع الوكيل في خطة مدفوعة وموافقتك على كل إجراء."
            : "Sending email requires Agent mode on a paid plan and your approval for each action."}
        </p>
      )}
      {access !== "read" && (!provider || provider === "google_calendar") && (
        <p>
          {ar
            ? "تتيح أدوات التقويم الحالية في زوكا عرض أحداث تقويمك الأساسي وإنشاء أحداث فيه. تبقى المحادثة للقراءة فقط؛ تنفيذ التغييرات يتطلب وضع الوكيل في خطة مدفوعة والصلاحيات اللازمة وموافقتك على كل إجراء. وتتم موافقة العضو في محادثته."
            : "ZOOKA’s current Calendar tools list events from your primary calendar and create events there. Chat remains read-only. External changes require Agent mode on a paid plan, the required permissions, and your approval for each action. Each external action requires the member’s approval in their own chat."}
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
