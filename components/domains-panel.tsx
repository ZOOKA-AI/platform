"use client";
import Link from "next/link";
import { useState } from "react";
import { connectorSettingsHref } from "@/lib/integrations/settings-link";
import { DomainOrder } from "./domain-order";

interface Site {
  id: string;
  name: string;
  customDomain: string | null;
  status: string;
}
interface Domain {
  name: string;
  expires: string;
  autoRenew: boolean | null;
  expired: boolean | null;
}
interface Lookup {
  domain: string;
  available: boolean;
  quote: null | {
    purchasePrice: number | string;
    renewalPrice: number | string | null;
    years: number;
  };
}
const input = "min-w-0 rounded-md border bg-transparent px-3 py-2";
const button = "rounded-md border px-3 py-2 font-medium disabled:opacity-50";
export function DomainsPanel({
  lang,
  sandbox,
  owner = false,
  dnsWrites = false,
  launch = false,
  live = false,
  initialDomain = "",
  initialYears = 1,
}: {
  lang: "ar" | "en";
  sandbox: string | null;
  owner?: boolean;
  dnsWrites?: boolean;
  launch?: boolean;
  live?: boolean;
  initialDomain?: string;
  initialYears?: 1 | 2 | 10;
}) {
  const t = (ar: string, en: string) => (lang === "ar" ? ar : en);
  const [domain, setDomain] = useState(initialDomain);
  const [sites, setSites] = useState<Site[]>([]);
  const [site, setSite] = useState("");
  const [domains, setDomains] = useState<Domain[]>([]);
  const [result, setResult] = useState<Lookup>();
  const [challenge, setChallenge] = useState<{ host: string; value: string }>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  function reset() {
    setChallenge(undefined);
    setMessage("");
    setResult(undefined);
  }
  async function run(
    action:
      | "TEST_REGISTER"
      | "TEST_RENEW"
      | "CHECK"
      | "SITES"
      | "LIST"
      | "INITIALIZE_DNS"
      | "DNS"
      | "CHALLENGE"
      | "LINK"
  ) {
    if (busy) {
      return;
    }
    setBusy(true);
    setMessage("");
    if (action === "LIST") {
      setDomains([]);
    }
    if (action === "CHECK") {
      setResult(undefined);
    }
    try {
      const response =
        action === "SITES"
          ? await fetch("/api/projects", { cache: "no-store" })
          : await fetch("/api/domains", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(
                action === "LIST"
                  ? { action }
                  : { action, domainName: domain, projectId: site || undefined }
              ),
            });
      const data = await response.json();
      if (!response.ok) {
        const messages: Record<string, string> = {
          REVIEW_REQUIRED: t(
            "راجع الطلب التجريبي قبل أي محاولة أخرى.",
            "Reconcile the sandbox attempt before retrying."
          ),
          IP_REQUIRED: t(
            "يلزم إعداد عنوان الخادم الثابت والسماح به لدى Namecheap.",
            "Configure and allowlist the server IPv4 address first."
          ),
          not_connected: t(
            "اربط حساب Namecheap من التكاملات.",
            "Connect Namecheap in Integrations first."
          ),
          EXTERNAL_DNS: t(
            "النطاق غير مفوض لـ Vercel DNS. أضف سجل الإثبات فقط لدى مزود DNS الحالي.",
            "External DNS. Add just the proof record at the current DNS provider."
          ),
          DNS_CONFLICT: t(
            "يوجد سجل إثبات آخر. لم تتغير السجلات.",
            "A different proof exists. No records were changed."
          ),
          DNS_PENDING: t(
            "لم يظهر سجل TXT المطلوب. تحقق منه وأعد المحاولة بعد انتشار DNS.",
            "TXT record unconfirmed. Check the value and retry after DNS propagation."
          ),
          SITE_CONFLICT: t(
            "تعذّر الربط. راجع النطاق والموقع المختار.",
            "Cannot attach. Check the domain and selected site."
          ),
        };
        setMessage(
          messages[data.code] ??
            t(
              "تعذّر إتمام الطلب. راجع الاسم والاتصال والصلاحيات.",
              "Request failed. Check the name, connection and permissions."
            )
        );
        return;
      }
      if (data.code === "SANDBOX_CONFIRMED") {
        setMessage(
          t(
            "أكّد Namecheap العملية في بيئة الاختبار فقط. لا ملكية حقيقية.",
            "Namecheap sandbox confirmed the test. No real ownership."
          )
        );
      }
      if (action === "CHECK") {
        setResult(data);
      }
      if (action === "LIST") {
        setDomains(data.domains);
        setMessage(
          t(
            "أول 100 نطاق حسب تاريخ الانتهاء. التواريخ بالشهر ثم اليوم ثم السنة.",
            "First 100 by expiry, dates in MM/DD/YYYY."
          )
        );
      }
      if (action === "SITES") {
        setSites(data.projects);
        setSite("");
        setChallenge(undefined);
        if (!data.projects.length) {
          setMessage(
            t(
              "لا توجد مشاريع مواقع في مساحة العمل.",
              "No site projects in this workspace."
            )
          );
        }
      }
      if (action === "DNS" || action === "INITIALIZE_DNS") {
        setMessage(
          t(
            "تحقق من انتشار السجل ثم احفظ الربط.",
            "Check propagation and verify the link."
          )
        );
      }
      if (action === "CHALLENGE") {
        setChallenge(data);
      }
      if (action === "LINK") {
        setMessage(
          t(
            "تم إثبات الملكية وحفظ النطاق. لم يبدأ إعداد التوجيه أو HTTPS.",
            "Ownership verified and domain saved. No routing or HTTPS setup was started."
          )
        );
        setSites([]);
        setSite("");
        setChallenge(undefined);
      }
    } catch {
      setMessage(
        t(
          "تعذّر تأكيد النتيجة. حدّث البيانات قبل إعادة المحاولة.",
          "Result unknown. Refresh before retrying."
        )
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="rounded-xl border p-4 text-sm"
      dir={lang === "ar" ? "rtl" : "ltr"}
      id="domains"
      open={initialDomain ? true : undefined}
    >
      <summary className="cursor-pointer font-semibold">
        ZOOKA Domains · {t("النطاقات", "Domains")}
      </summary>
      <fieldset className="mt-4 flex min-w-0 flex-col gap-3" disabled={busy}>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            run("CHECK");
          }}
        >
          <input
            aria-label={t("اسم النطاق", "Domain name")}
            className={`${input} flex-1`}
            dir="ltr"
            maxLength={253}
            onChange={(event) => {
              reset();
              setDomain(event.target.value);
            }}
            placeholder="example.com"
            required
            value={domain}
          />
          <button className={`${button} bg-teal-800 text-white`} type="submit">
            {t("فحص التوفر", "Check availability")}
          </button>
        </form>
        {result && (
          <p>
            Vercel · <bdi>{result.domain}</bdi> ·{" "}
            {result.available
              ? t("متاح عند الفحص", "Available at check time")
              : t("غير متاح", "Unavailable")}{" "}
            {result.quote && (
              <span>
                {" "}
                · {t("التسجيل", "Registration")} {result.quote.purchasePrice} ·{" "}
                {t("التجديد", "Renewal")} {result.quote.renewalPrice ?? "—"} ·{" "}
                {t("المدة بالسنوات", "Years")} {result.quote.years}
              </span>
            )}
          </p>
        )}
        <p className="opacity-75">
          {t(
            "بحث Vercel استرشادي. أدخل النطاق واعرض المواقع واختر موقعًا لتسعير Namecheap.",
            "Vercel prices are indicative. Enter a domain, load sites and select a site to request Namecheap pricing."
          )}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button className={button} onClick={() => run("LIST")} type="button">
            {t("نطاقاتي في Namecheap", "My Namecheap domains")}
          </button>
          <Link className="underline" href={connectorSettingsHref("namecheap")}>
            {t("إعداد الاتصال", "Connection settings")}
          </Link>
          <button className={button} onClick={() => run("SITES")} type="button">
            {t("عرض مواقع العمل", "Load workspace sites")}
          </button>
        </div>
        {domains.map((d) => (
          <button
            className="flex flex-wrap justify-between gap-2 border-b py-2"
            key={d.name}
            onClick={() => {
              reset();
              setDomain(d.name);
            }}
            type="button"
          >
            <bdi>{d.name}</bdi>
            <span>
              {d.expired ? t("منتهي", "Expired") : t("الانتهاء", "Expiry")}{" "}
              {d.expires} · {t("التجديد التلقائي", "Auto-renew")}{" "}
              {d.autoRenew === null
                ? "—"
                : d.autoRenew
                  ? t("نعم", "On")
                  : t("لا", "Off")}
            </span>
          </button>
        ))}
        {sites.length > 0 && (
          <>
            <select
              aria-label={t("الموقع", "Site")}
              className={input}
              onChange={(event) => {
                reset();
                setSite(event.target.value);
              }}
              value={site}
            >
              <option value="">
                {t("اختر مشروع موقع", "Choose a site project")}
              </option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.customDomain || s.status}
                </option>
              ))}
            </select>
            <button
              className={button}
              disabled={!domain || !site}
              onClick={() => run("CHALLENGE")}
              type="button"
            >
              {t("عرض سجل إثبات الملكية", "Show ownership record")}
            </button>
          </>
        )}
        {owner && site && domain && (
          <DomainOrder
            domain={domain}
            initialYears={domain === initialDomain ? initialYears : 1}
            key={site + domain}
            lang={lang}
            launch={launch}
            live={live}
            site={site}
          />
        )}
        {challenge && (
          <div className="grid gap-2">
            <p>
              {t(
                "أضف سجل TXT في DNS ثم تحقق لحفظ الربط.",
                "Add the DNS TXT record, then verify to save the link."
              )}
            </p>
            {owner && dnsWrites && (
              <button
                className={button}
                onClick={() => run("DNS")}
                type="button"
              >
                {t(
                  "إضافة سجل الإثبات عبر Vercel DNS",
                  "Add proof using Vercel DNS"
                )}
              </button>
            )}
            {owner && dnsWrites && (
              <button
                className={button}
                onClick={() => run("INITIALIZE_DNS")}
                type="button"
              >
                {t(
                  "توجيه نطاق Namecheap جديد وفارغ للموقع وإضافة سجل الملكية",
                  "Route a new empty Namecheap zone and add proof"
                )}
              </button>
            )}
            <code className="break-all" dir="ltr">
              {challenge.host} TXT {challenge.value}
            </code>
            <button
              className={button}
              onClick={() => run("LINK")}
              type="button"
            >
              {t("تحقق واربط بالموقع", "Verify and attach")}
            </button>
          </div>
        )}
        {sandbox && domain === sandbox && (
          <div className="flex flex-wrap items-center gap-2 rounded border p-3">
            <strong>
              Namecheap Sandbox ·{" "}
              {t("تجربة لسنة واحدة فقط", "One test year only")}
            </strong>
            <button
              className={button}
              onClick={() => run("TEST_REGISTER")}
              type="button"
            >
              {t("تجربة التسجيل", "Test registration")}
            </button>
            <button
              className={button}
              onClick={() => run("TEST_RENEW")}
              type="button"
            >
              {t("تجربة التجديد", "Test renewal")}
            </button>
          </div>
        )}
        <p role="status">{busy ? t("جارٍ التحقق…", "Checking…") : message}</p>
      </fieldset>
    </details>
  );
}
