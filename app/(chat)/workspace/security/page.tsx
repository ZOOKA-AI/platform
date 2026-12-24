import { redirect } from "next/navigation";
import { SecurityConsole } from "@/components/security-console";
import { adminPageContext } from "@/lib/admin/page-guard";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import { loadSecurityPosture, stateLabel } from "@/lib/security/posture";

const stateClass: Record<string, string> = {
  needs_action: "border-red-500/40 bg-red-500/10 text-red-200",
  measured: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
  unmeasured: "border-amber-500/40 bg-amber-500/10 text-amber-200",
};

export default async function WorkspaceSecurityPage() {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }
  const lang = await getLang();
  const admin = await adminPageContext();

  return (
    <main
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4"
      dir={dirOf(lang)}
      lang={lang}
      style={{ fontFamily: fontOf(lang) }}
    >
      <SecurityConsole
        canManage={context.role === "owner" || context.role === "admin"}
        key={context.organizationId}
        lang={lang}
      />
      {admin ? <SecurityPosture /> : null}
    </main>
  );
}

function SecurityPosture() {
  // The rows below describe the platform owner's own accounts and devices.
  // Owning a workspace (which every sign-up does) must not reveal them, so
  // the page requires the platform admin grant, like /admin.
  const { measuredAt, rows, actions, release, auditReportUrl } =
    loadSecurityPosture();

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">
          حالة أمان المنصة · Platform security posture
        </h2>
        <p className="text-sm opacity-70">
          كل صف في هذه الصفحة ناتج فحص حقيقي بتاريخه. ما لم يُقس مكتوب أنه غير
          مقيس، لا مُقدَّرًا. الصفحة لا تفحص جهازك ولا تطلب صلاحيات: هي سجل حالة
          وخطوات تنفيذ.
        </p>
        <p className="text-xs opacity-60">
          {measuredAt ? `آخر قياس: ${measuredAt}` : "لا يوجد قياس مسجّل بعد."}
        </p>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">حالة الحسابات والأجهزة</h2>
        <ul className="flex flex-col gap-3">
          {rows.length === 0 ? (
            <li className="text-sm opacity-70">لا توجد حسابات مقيسة.</li>
          ) : null}
          {rows.map((row) => (
            <li
              className="border-border/60 rounded-lg border p-3"
              key={`${row.area}-${row.account}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col">
                  <span className="text-sm font-semibold">{row.area}</span>
                  <span className="text-xs opacity-60">{row.account}</span>
                </div>
                <span
                  className={`rounded-full border px-2 py-0.5 text-xs ${stateClass[row.state]}`}
                >
                  {stateLabel(row.state)}
                </span>
              </div>
              <p className="mt-2 text-sm opacity-80">{row.detail}</p>
              <p className="mt-1 text-xs opacity-50">قياس: {row.measuredAt}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">
          خطوات مفتوحة ({actions.length})
        </h2>
        <ol className="flex flex-col gap-3">
          {actions.map((action, index) => (
            <li
              className="border-border/60 rounded-lg border p-3"
              key={action.id}
            >
              <p className="text-sm font-semibold">
                {index + 1}. {action.title}
              </p>
              <p className="mt-1 text-sm opacity-80">{action.why}</p>
              <p className="mt-2 text-xs opacity-70">{action.where}</p>
            </li>
          ))}
        </ol>
      </section>

      {release ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-semibold">
            تطبيق صياد · الإصدار {release.version}
          </h2>
          <div className="border-border/60 rounded-lg border p-3">
            <p className="text-sm opacity-80">
              حارس محلي على أندرويد يمسك شبكة أي تطبيق تحجزه ويسجّل حركته. البصمة
              أدناه تخص الملف المسلَّم نفسه.
            </p>
            <dl className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <div>
                <dt className="opacity-60">الحزمة</dt>
                <dd className="font-mono">{release.packageName}</dd>
              </div>
              <div>
                <dt className="opacity-60">الإصدار</dt>
                <dd className="font-mono">
                  {release.version} ({release.versionCode})
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="opacity-60">SHA-256</dt>
                <dd className="font-mono break-all">{release.sha256}</dd>
              </div>
            </dl>
            <div className="mt-3 flex flex-wrap gap-3">
              <a
                className="border-border rounded-md border px-3 py-2 text-sm hover:opacity-80"
                href={release.downloadUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                تنزيل صياد {release.version}
              </a>
              {auditReportUrl ? (
                <a
                  className="border-border rounded-md border px-3 py-2 text-sm hover:opacity-80"
                  href={auditReportUrl}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  تقرير الفحص الكامل
                </a>
              ) : null}
            </div>
            <p className="mt-3 text-xs opacity-60">
              التثبيت على سامسونج يحتاج إيقاف «الحماية المتقدمة» مؤقتًا، ثم إعادة
              تفعيلها بعد التثبيت.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="border-border/60 rounded-lg border p-3">
              <h3 className="text-sm font-semibold">ما يفعله</h3>
              <ul className="mt-2 list-disc space-y-1 pe-5 text-xs opacity-80">
                {release.capabilities.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div className="border-border/60 rounded-lg border p-3">
              <h3 className="text-sm font-semibold">ما لا يستطيعه</h3>
              <ul className="mt-2 list-disc space-y-1 pe-5 text-xs opacity-80">
                {release.limits.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
