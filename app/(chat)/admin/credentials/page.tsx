import { SectionView } from "@/components/admin/ui";
import { readCredentialRegistry, STATUS_LABELS } from "@/lib/admin/credentials";
import { AdminDenied, adminPageContext } from "@/lib/admin/page-guard";

export const metadata = { title: "مركز إدارة الاعتمادات — ZOOKA-AI" };

export default async function CredentialsPage() {
  const admin = await adminPageContext();
  if (!admin) {
    return <AdminDenied />;
  }

  const ar = admin.lang === "ar";
  const snapshot = readCredentialRegistry();

  return (
    <SectionView
      description={
        ar
          ? "لقطة مؤرخة لحالة الاعتمادات وصلاحياتها."
          : "Dated snapshot of credential status and scopes."
      }
      lang={admin.lang}
      title={ar ? "مركز إدارة الاعتمادات" : "Credential control center"}
    >
      {snapshot ? (
        <>
          <p className="text-sm text-white/70">
            {ar ? "تاريخ اللقطة " : "Snapshot generated "}
            <time dateTime={snapshot.generated_at} dir="ltr">
              {snapshot.generated_at}
            </time>
          </p>
          <ul className="grid gap-3">
            {snapshot.entries.map((entry) => (
              <li
                className="rounded-lg border border-white/10 p-3"
                key={entry.id}
              >
                <h2 className="font-medium">{entry.service}</h2>
                <dl className="mt-2 grid gap-1 text-sm text-white/70">
                  <div>
                    <dt>{ar ? "الحالة" : "Status"}</dt>
                    <dd>{STATUS_LABELS[entry.status][admin.lang]}</dd>
                  </div>
                  <div>
                    <dt>{ar ? "مصدر التخزين" : "Storage category"}</dt>
                    <dd>{entry.storage}</dd>
                  </div>
                  <div>
                    <dt>{ar ? "الصلاحيات" : "Scopes"}</dt>
                    <dd>{entry.scopes.join(", ") || "—"}</dd>
                  </div>
                  <div>
                    <dt>{ar ? "انتهاء الصلاحية" : "Expiry"}</dt>
                    <dd>{entry.expiry ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>{ar ? "آخر تحقق" : "Last verified"}</dt>
                    <dd>{entry.last_verified ?? "—"}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p role="status">
          {ar
            ? "بيانات حالة الاعتمادات غير متاحة."
            : "Credential status data is unavailable."}
        </p>
      )}
    </SectionView>
  );
}
