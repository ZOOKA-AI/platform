import { redirect } from "next/navigation";
import { DeleteAccountButton } from "@/components/delete-account-button";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { getLang } from "@/lib/i18n";

export default async function AccountSettingsPage() {
  const context = await getWorkspaceContext();
  if (!context || context.user.type === "guest") {
    redirect("/login");
  }
  const lang = await getLang();
  const ar = lang === "ar";

  return (
    <main
      className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-6"
      dir={ar ? "rtl" : "ltr"}
    >
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">
          {ar ? "إعدادات الحساب" : "Account settings"}
        </h1>
        <p className="text-muted-foreground text-sm">
          {ar
            ? "إدارة بيانات حسابك وخصوصيتك."
            : "Manage your account data and privacy."}
        </p>
      </header>
      <section className="flex flex-col gap-4 rounded-lg border p-5">
        <h2 className="text-lg font-medium">
          {ar ? "تنزيل نسخة من بياناتك" : "Download a copy of your data"}
        </h2>
        <p className="text-muted-foreground text-sm leading-6">
          {ar
            ? "ملف JSON يضم بيانات حسابك وعضوياتك ومحادثاتك ورسائلك ومستنداتك وسجل استخدامك وذاكرة الوكيل الخاصة بك. لا يتضمن كلمة المرور أو رموز الربط أو أسرار مساحة العمل أو محتوى الأعضاء الآخرين."
            : "A JSON file with your account, memberships, chats, messages, documents, usage history and your agent memory. It never includes your password, connection tokens, workspace secrets, or other members' content."}
        </p>
        <a
          className="hover:bg-muted inline-flex w-fit items-center rounded-md border px-4 py-2 text-sm font-medium"
          download
          href="/api/account/export"
        >
          {ar ? "تنزيل بياناتي (JSON)" : "Download my data (JSON)"}
        </a>
      </section>
      <section className="border-destructive/40 flex flex-col gap-4 rounded-lg border p-5">
        <h2 className="text-lg font-medium">
          {ar ? "حذف الحساب والبيانات" : "Delete account and data"}
        </h2>
        <p className="text-muted-foreground text-sm leading-6">
          {ar
            ? "يحذف هذا الإجراء حسابك ومحادثاتك وملفاتك وبيانات الاستخدام من جميع مساحات العمل. لحماية فريقك، انقل ملكية المساحات التي تضم أعضاء آخرين أولاً، وألغِ أي اشتراك نشط."
            : "This removes your account, chats, files, and usage data across workspaces. To protect your team, transfer ownership of workspaces with other members and cancel active subscriptions first."}
        </p>
        <DeleteAccountButton lang={lang} />
      </section>
    </main>
  );
}
