import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getTrafficSnapshotForOrganization } from "@/lib/analytics/growth";
import { growthNotice } from "@/lib/analytics/growth-notice";
import { requirePlatformRole } from "@/lib/auth/platform-role";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { adminDb } from "@/lib/db/queries";
import { getGrowthFunnel } from "@/lib/growth/funnel";
import { getJourney } from "@/lib/growth/journey";
import { readSettings } from "@/lib/growth/referrals";
import { getLang } from "@/lib/i18n";
import { JourneySection } from "./journey-section";
import { PartnerOpportunities } from "./partner-opportunities";

export default async function GrowthAdminPage() {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }
  if (context.role !== "owner") {
    redirect("/workspace");
  }
  /*
   * Everything on this page is platform-wide: the referral economy in
   * GrowthSettings, the RewardLedger of every workspace and the GrowthAudit log.
   * Owning one workspace is not a grant over those — every new sign-up owns its
   * own workspace — so the page requires the platform admin role.
   */
  const platformAdmin = await requirePlatformRole("admin", "page.admin.growth");
  if (!platformAdmin) {
    redirect("/workspace");
  }

  const lang = await getLang();
  const ar = lang === "ar";
  const settings = await readSettings();
  // Prefer the workspace's own read-only Google grant; fall back to the
  // deployment service account when the owner has not connected one yet.
  const traffic = await getTrafficSnapshotForOrganization(
    context.organizationId
  );
  const notice = growthNotice(traffic, ar);
  /*
   * Signup-to-usage funnel. This is platform-wide data: it aggregates every
   * workspace's signups, so it is gated on the platform grant, not on being the
   * owner of one workspace. A workspace owner who is not a platform admin gets
   * no funnel at all rather than a slice of everyone else's numbers.
   */
  const funnel = platformAdmin
    ? await getGrowthFunnel(30).catch(() => null)
    : null;
  const journey = platformAdmin ? await getJourney(30).catch(() => null) : null;

  let recent: Record<string, unknown>[] = [];
  let audit: Record<string, unknown>[] = [];
  try {
    recent = (await adminDb().execute(sql`
      SELECT "id"::text AS id, "kind", "points", "status", "createdAt"
      FROM "RewardLedger" ORDER BY "createdAt" DESC LIMIT 20
    `)) as unknown as Record<string, unknown>[];
    audit = (await adminDb().execute(sql`
      SELECT "id", "action", "createdAt" FROM "GrowthAudit" ORDER BY "createdAt" DESC LIMIT 10
    `)) as unknown as Record<string, unknown>[];
  } catch {
    recent = [];
    audit = [];
  }

  const fields: [string, number][] = [
    ["pointsWelcome", settings.pointsWelcome],
    ["pointsReferrerVerified", settings.pointsReferrerVerified],
    ["pointsReferrerFirstTask", settings.pointsReferrerFirstTask],
    ["pointsFirstTask", settings.pointsFirstTask],
    ["ambassadorThreshold", settings.ambassadorThreshold],
    ["bonusAtTenReferrals", settings.bonusAtTenReferrals],
    ["monthlyBudgetPoints", settings.monthlyBudgetPoints],
  ];

  return (
    <div
      className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6"
      dir={ar ? "rtl" : "ltr"}
    >
      <header>
        <h1 className="text-2xl font-semibold">
          {ar ? "إدارة النمو" : "Growth admin"}
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {ar
            ? "برنامج الإحالة مفتوح. القيم تُطبَّق فورًا على المكافآت الجديدة، وكل تعديل يُسجَّل في سجل غير قابل للتغيير."
            : "Referral program is live. Values apply to new rewards immediately, and every change lands in an append-only audit log."}
        </p>
      </header>

      {platformAdmin.role === "super_admin" && (
        <PartnerOpportunities lang={lang} />
      )}

      <form
        action={async (formData: FormData) => {
          "use server";
          const { updateGrowthSettings } = await import("./actions");
          await updateGrowthSettings(formData);
        }}
        className="bg-card space-y-3 rounded-2xl border p-4"
      >
        <label className="flex items-center gap-2 text-sm">
          <input
            defaultChecked={settings.programEnabled}
            name="programEnabled"
            type="checkbox"
          />
          {ar ? "تفعيل برنامج الإحالة" : "Referral program enabled"}
        </label>
        <div className="grid grid-cols-2 gap-3">
          {fields.map(([name, value]) => (
            <label className="text-muted-foreground text-xs" key={name}>
              {name}
              <input
                className="bg-background text-foreground mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                defaultValue={value}
                min={0}
                name={name}
                type="number"
              />
            </label>
          ))}
        </div>
        <button
          className="rounded-lg bg-[#2E86AB] px-4 py-2 text-sm font-medium text-white"
          type="submit"
        >
          {ar ? "حفظ" : "Save"}
        </button>
      </form>

      <section className="bg-card rounded-2xl border p-4">
        <h2 className="text-sm font-semibold">
          {ar
            ? "قمع التسجيل إلى الاستخدام (٣٠ يومًا)"
            : "Signup to usage funnel (30 days)"}
        </h2>
        {platformAdmin ? (
          funnel === null ? (
            <p className="text-muted-foreground mt-2 text-sm">
              {ar
                ? "القياس غير متاح بعد: يلزم تطبيق هجرة 0067 لإضافة تاريخ التسجيل ومصدره."
                : "Not measurable yet: migration 0067 adds the signup time and channel."}
            </p>
          ) : (
            <>
              <p className="text-muted-foreground mt-1 text-xs">
                {ar
                  ? `${funnel.totals.signups} تسجيلًا، ${funnel.totals.activated} استخدم المنصة فعلًا.`
                  : `${funnel.totals.signups} signups, ${funnel.totals.activated} actually used the product.`}
              </p>
              <table className="mt-3 w-full text-sm">
                <thead className="text-muted-foreground text-xs">
                  <tr>
                    <th className="py-1 text-start font-normal">
                      {ar ? "المصدر" : "Source"}
                    </th>
                    <th className="py-1 text-end font-normal">
                      {ar ? "تسجيل" : "Signups"}
                    </th>
                    <th className="py-1 text-end font-normal">
                      {ar ? "استخدام" : "Activated"}
                    </th>
                    <th className="py-1 text-end font-normal">
                      {ar ? "نشِط ٧ أيام" : "Active 7d"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {funnel.rows.map((row) => (
                    <tr key={row.source}>
                      <td className="py-1.5">{row.source}</td>
                      <td className="py-1.5 text-end font-mono">
                        {row.signups}
                      </td>
                      <td className="py-1.5 text-end font-mono">
                        {row.activated}
                      </td>
                      <td className="py-1.5 text-end font-mono">
                        {row.activeLast7d}
                      </td>
                    </tr>
                  ))}
                  {funnel.rows.length === 0 ? (
                    <tr>
                      <td className="text-muted-foreground py-2" colSpan={4}>
                        {ar
                          ? "لا تسجيلات في هذه الفترة."
                          : "No signups in this window."}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
              {funnel.totals.unattributedSignups > 0 ? (
                <p className="text-muted-foreground mt-2 text-xs">
                  {ar
                    ? `${funnel.totals.unattributedSignups} حسابًا بلا مصدر مسجَّل داخل الفترة.`
                    : `${funnel.totals.unattributedSignups} accounts in this window carry no channel.`}
                </p>
              ) : null}
              {funnel.totals.unknownSignupDate > 0 ? (
                <p className="text-muted-foreground mt-1 text-xs">
                  {ar
                    ? `${funnel.totals.unknownSignupDate} حسابًا قديمًا بلا تاريخ تسجيل موثوق؛ يُعرض كمجهول ولا يُؤرَّخ بالتخمين.`
                    : `${funnel.totals.unknownSignupDate} older accounts have no trustworthy signup date; shown as unknown, never guessed.`}
                </p>
              ) : null}
            </>
          )
        ) : (
          <p className="text-muted-foreground mt-2 text-sm">
            {ar
              ? "هذا القسم لإدارة المنصة فقط: يجمع تسجيلات كل المساحات."
              : "Platform administration only: it aggregates signups across all workspaces."}
          </p>
        )}
      </section>

      {platformAdmin ? <JourneySection ar={ar} journey={journey} /> : null}

      <section className="bg-card rounded-2xl border p-4">
        <h2 className="text-sm font-semibold">
          {ar ? "أحدث المكافآت" : "Recent rewards"}
        </h2>
        <ul className="mt-2 divide-y text-sm">
          {recent.length === 0 ? (
            <li className="text-muted-foreground py-2">
              {ar ? "لا سجلات." : "No records."}
            </li>
          ) : (
            recent.map((row) => (
              <li
                className="flex items-center justify-between py-2"
                key={String(row.id)}
              >
                <span>{String(row.kind)}</span>
                <span className="flex items-center gap-3">
                  <span className="text-muted-foreground">
                    {String(row.status)}
                  </span>
                  <span className="font-semibold">{String(row.points)}</span>
                </span>
              </li>
            ))
          )}
        </ul>
      </section>

      <section className="bg-card rounded-2xl border p-4">
        <h2 className="text-sm font-semibold">
          {ar ? "سجل التعديلات" : "Adjustment audit"}
        </h2>
        <ul className="text-muted-foreground mt-2 space-y-1 text-xs">
          {audit.length === 0 ? (
            <li>{ar ? "لا تعديلات." : "No adjustments."}</li>
          ) : (
            audit.map((row) => (
              <li className="font-mono" key={String(row.id)}>
                {String(row.action)} ·{" "}
                {new Date(row.createdAt as string).toISOString()}
              </li>
            ))
          )}
        </ul>
      </section>

      <section className="bg-card rounded-2xl border p-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">
            {ar ? "حركة الموقع · آخر 28 يومًا" : "Traffic · last 28 days"}
          </h2>
          {traffic.generatedAt ? (
            <span className="text-muted-foreground text-[10px]">
              {new Date(traffic.generatedAt)
                .toISOString()
                .slice(0, 16)
                .replace("T", " ")}{" "}
              UTC
            </span>
          ) : null}
        </div>

        <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-2 text-[11px]">
          {traffic.source === "workspace_oauth" ? (
            <span>
              {ar
                ? "متصل بحساب Google الخاص بك بصلاحية قراءة فقط."
                : "Connected to your own Google account with read-only access."}
            </span>
          ) : (
            <div className="space-y-2">
              <p>
                {ar
                  ? "يطلب هذا الربط قراءة تقارير حركة الموقع في Google Analytics وأداء البحث في Search Console لعرضها في لوحة النمو."
                  : "This connection requests read access to site traffic in Google Analytics and search performance in Search Console for your Growth dashboard."}{" "}
                <a className="underline" href="/privacy">
                  {ar ? "سياسة الخصوصية" : "Privacy policy"}
                </a>
              </p>
              <a
                className="hover:bg-muted rounded-full border px-3 py-1 font-semibold"
                href="/api/integrations/google-growth/connect"
              >
                {ar
                  ? "اربط Google Analytics وSearch Console"
                  : "Connect Google Analytics and Search Console"}
              </a>
            </div>
          )}
          {traffic.source === "workspace_oauth" ? (
            <a className="underline" href="/api/integrations/google-growth">
              {ar ? "حالة الاتصال" : "Connection status"}
            </a>
          ) : null}
        </div>

        {traffic.configured ? null : (
          <p className="text-muted-foreground mt-2 text-xs">
            {ar
              ? "لم تُضبط مصادر الزيارات بعد. المطلوب في متغيّرات البيئة: GOOGLE_GROWTH_SA_JSON وGA4_PROPERTY_ID وGSC_SITE. لا تُعرض أي أرقام قبل ذلك."
              : "Traffic sources are not configured. Required environment: GOOGLE_GROWTH_SA_JSON, GA4_PROPERTY_ID and GSC_SITE. No numbers are shown before that."}
          </p>
        )}

        {traffic.configured && traffic.ga4 ? (
          <div className="mt-3 space-y-4">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border p-2">
                <div className="text-lg font-semibold">
                  {traffic.ga4.sessions}
                </div>
                <div className="text-muted-foreground text-[10px]">
                  {ar ? "جلسات" : "sessions"}
                </div>
              </div>
              <div className="rounded-xl border p-2">
                <div className="text-lg font-semibold">{traffic.ga4.users}</div>
                <div className="text-muted-foreground text-[10px]">
                  {ar ? "مستخدمون" : "users"}
                </div>
              </div>
              <div className="rounded-xl border p-2">
                <div className="text-lg font-semibold">{traffic.ga4.views}</div>
                <div className="text-muted-foreground text-[10px]">
                  {ar ? "مشاهدات" : "views"}
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold">
                  {ar ? "القنوات" : "Channels"}
                </h3>
                <ul className="text-muted-foreground mt-1 space-y-1 text-xs">
                  {traffic.ga4.channels.length === 0 ? (
                    <li>{ar ? "لا بيانات." : "No data."}</li>
                  ) : (
                    traffic.ga4.channels.map((row) => (
                      <li
                        className="flex justify-between gap-2"
                        key={row.label}
                      >
                        <span className="truncate font-mono">{row.label}</span>
                        <span className="font-semibold">{row.sessions}</span>
                      </li>
                    ))
                  )}
                </ul>
              </div>
              <div>
                <h3 className="text-xs font-semibold">
                  {ar ? "أهم الصفحات" : "Top pages"}
                </h3>
                <ul className="text-muted-foreground mt-1 space-y-1 text-xs">
                  {traffic.ga4.pages.length === 0 ? (
                    <li>{ar ? "لا بيانات." : "No data."}</li>
                  ) : (
                    traffic.ga4.pages.map((row) => (
                      <li className="flex justify-between gap-2" key={row.path}>
                        <span className="truncate font-mono">{row.path}</span>
                        <span className="font-semibold">{row.views}</span>
                      </li>
                    ))
                  )}
                </ul>
              </div>
            </div>
          </div>
        ) : null}

        {traffic.ga4 ? (
          <p className="text-muted-foreground mt-2 text-[10px]">
            {ar
              ? "قد يتجاوز مجموع جلسات القنوات عدد الجلسات الكلي، لأن GA4 قد ينسب الجلسة الواحدة إلى أكثر من قناة."
              : "Channel sessions can add up to more than the total, because GA4 may attribute one session to more than one channel group."}
          </p>
        ) : null}

        {traffic.gsc ? (
          <div className="mt-4 space-y-2 border-t pt-3">
            <h3 className="text-xs font-semibold">
              {ar ? "بحث Google" : "Google Search"}
            </h3>
            <div className="grid grid-cols-4 gap-2 text-center text-xs">
              <div>
                <div className="font-semibold">{traffic.gsc.clicks}</div>
                <div className="text-muted-foreground text-[10px]">
                  {ar ? "نقرات" : "clicks"}
                </div>
              </div>
              <div>
                <div className="font-semibold">{traffic.gsc.impressions}</div>
                <div className="text-muted-foreground text-[10px]">
                  {ar ? "ظهور" : "impressions"}
                </div>
              </div>
              <div>
                <div className="font-semibold">
                  {(traffic.gsc.ctr * 100).toFixed(1)}%
                </div>
                <div className="text-muted-foreground text-[10px]">
                  {ar ? "نسبة النقر" : "CTR"}
                </div>
              </div>
              <div>
                <div className="font-semibold">
                  {traffic.gsc.position.toFixed(1)}
                </div>
                <div className="text-muted-foreground text-[10px]">
                  {ar ? "متوسط الترتيب" : "position"}
                </div>
              </div>
            </div>
            <ul className="text-muted-foreground space-y-1 text-xs">
              {traffic.gsc.queries.map((row) => (
                <li className="flex justify-between gap-2" key={row.query}>
                  <span className="truncate">{row.query}</span>
                  <span className="font-mono">
                    {row.clicks}/{row.impressions}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {notice ? (
          <p
            className={`mt-3 text-[11px] ${
              notice.tone === "failure" ? "text-red-600" : "text-amber-600"
            }`}
            role="status"
          >
            {notice.message}
          </p>
        ) : null}
      </section>
    </div>
  );
}
