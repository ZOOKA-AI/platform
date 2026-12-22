"use client";
import Link from "next/link";
import { useState } from "react";
import { connectorSettingsHref } from "@/lib/integrations/settings-link";

interface Revision {
  version: number;
  history: string[];
  pending?: boolean;
  deployment?: string;
}
interface Site {
  id: string;
  name: string;
}
const field = "rounded-md border px-3 py-2 text-sm disabled:opacity-50";
export function SiteEditor({
  lang,
  publish = false,
}: {
  lang: "ar" | "en";
  publish?: boolean;
}) {
  const t = (ar: string, en: string) => (lang === "ar" ? ar : en);
  const [sites, setSites] = useState<Site[]>([]);
  const [id, setId] = useState("");
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [html, setHtml] = useState("");
  const [state, setState] = useState<Revision>();
  const [domain, setDomain] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function run(requested: string, selected = id) {
    let action = requested;
    let target = selected;
    if (busy) {
      return;
    }
    setMessage("");
    setUrl("");
    setBusy(true);
    try {
      if (action === "LIST" || action === "CREATE") {
        const r = await fetch(
          "/api/projects",
          action === "LIST"
            ? { cache: "no-store" }
            : {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name, subdomain: slug }),
              }
        );
        if (!r.ok) {
          throw new Error("Site request failed");
        }
        const data = await r.json();
        if (action === "LIST") {
          setSites(data.projects);
          return;
        }
        setSites([data.project, ...sites]);
        target = data.project.id;
        action = "OPEN";
      }
      const response = await fetch("/api/domains", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SITE",
          id: target,
          command: {
            action,
            version: action === "OPEN" ? undefined : state?.version,
            html: action === "SAVE" ? html : undefined,
          },
        }),
      });
      const data = await response.json();
      if (data.state) {
        setId(target);
        setState(data.state);
        setHtml(data.state.history[0] ?? "");
        setDomain(data.domain ?? "");
      }
      if (data.verifiedUrl) {
        setUrl(data.verifiedUrl);
      }
      const labels: Record<string, string> = {
        OPEN: t("تم فتح الموقع.", "Site loaded."),
        SAVED: t("تم حفظ نسخة خاصة.", "Private revision saved."),
        SUBMITTED: t(
          "أُرسل طلب النشر. تحقق من النتيجة بعد اكتمال البناء.",
          "Deployment submitted. Verify after the build finishes."
        ),
        NOT_READY: t(
          "النشر غير جاهز. راجع حالة البناء.",
          "Deployment not ready. Check build status."
        ),
        PROVIDER_UNCONFIRMED: t(
          "تعذر تأكيد العملية. راجع المزوّد قبل الإعادة.",
          "Unconfirmed. Check the provider before retrying."
        ),
        CONNECT_VERCEL: t(
          "اربط حساب Vercel الخاص بمساحة العمل.",
          "Connect this workspace’s Vercel account."
        ),
        ONLINE: t(
          "تم التحقق من النسخة عبر HTTPS.",
          "Release verified over HTTPS."
        ),
        TLS_PENDING: t(
          "لم يتم إثبات HTTPS للنسخة بعد.",
          "HTTPS verification pending."
        ),
        DOMAIN_PENDING: t(
          "انتظار إثبات النطاق لدى المزوّد.",
          "Provider domain verification pending."
        ),
        RELOAD_OR_RECONCILE: t(
          "افتح الموقع مجددًا وراجع آخر نشر قبل المتابعة.",
          "Reopen the site and reconcile the last deployment."
        ),
      };
      setMessage(
        labels[data.code] ?? data.code ?? t("فشل الطلب", "Request failed")
      );
    } catch {
      setMessage(
        t(
          "تعذر تأكيد الطلب. راجع البيانات قبل التكرار.",
          "Request unconfirmed. Check the data before retrying."
        )
      );
    } finally {
      setBusy(false);
    }
  }
  const changed = !!state && html !== (state.history[0] ?? "");
  return (
    <details
      className="rounded-xl border p-4 text-sm"
      dir={lang === "ar" ? "rtl" : "ltr"}
    >
      <summary className="cursor-pointer font-semibold">
        ZOOKA Sites · {t("تطوير واستضافة المواقع", "Edit and host websites")}
      </summary>
      <fieldset className="mt-4 grid min-w-0 gap-3" disabled={busy}>
        <div className="flex flex-wrap gap-2">
          <input
            aria-label={t("اسم الموقع", "Site name")}
            className={field}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("اسم الموقع", "Site name")}
            value={name}
          />
          <input
            aria-label="Site slug"
            className={field}
            dir="ltr"
            onChange={(e) => setSlug(e.target.value)}
            placeholder="site-name"
            value={slug}
          />
          <button
            className={field}
            disabled={changed || !slug || name.trim().length < 2}
            onClick={() => run("CREATE")}
            type="button"
          >
            {t("إنشاء موقع", "Create site")}
          </button>
          <button className={field} onClick={() => run("LIST")} type="button">
            {t("عرض المواقع", "List sites")}
          </button>
        </div>
        {sites.map((s) => (
          <button
            className={field}
            disabled={changed}
            key={s.id}
            onClick={() => run("OPEN", s.id)}
            type="button"
          >
            {s.name}
          </button>
        ))}
        {state && (
          <>
            <p>
              {sites.find((s) => s.id === id)?.name} ·{" "}
              {domain || t("بدون نطاق مخصص", "No custom domain")}
            </p>
            <label>
              {t(
                "استيراد صفحة محلية للمعاينة قبل الحفظ",
                "Import a local page for preview before saving"
              )}
              <input
                accept=".html,.htm,text/html"
                className={field}
                disabled={changed || state.pending}
                onChange={async (e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (!file) {
                    return;
                  }
                  setBusy(true);
                  try {
                    if (file.size > 1_200_000) {
                      throw new Error("size");
                    }
                    const page = await file.text();
                    if (!page.trim() || page.length > 300_000) {
                      throw new Error("length");
                    }
                    setHtml(page);
                    setMessage(
                      t(
                        "راجع المعاينة ثم احفظ النسخة.",
                        "Review the preview and save the revision."
                      )
                    );
                  } catch {
                    setMessage(
                      t(
                        "تعذر فتح الملف. الحد الأقصى 300 ألف حرف.",
                        "Cannot load this file. Maximum 300,000 characters."
                      )
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
                type="file"
              />
            </label>
            <label>
              {t(
                "ملف HTML واحد مع الأنماط المضمّنة",
                "Single HTML file with inline styles"
              )}
              <textarea
                className="mt-2 h-56 w-full rounded border p-3 font-mono"
                dir="ltr"
                maxLength={300_000}
                onChange={(e) => setHtml(e.target.value)}
                value={html}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                className={field}
                disabled={!changed || !html.trim() || state.pending}
                onClick={() => run("SAVE")}
                type="button"
              >
                {t("حفظ نسخة", "Save revision")}
              </button>
              <select
                aria-label="Revision"
                className={field}
                onChange={(e) => setHtml(state.history[Number(e.target.value)])}
                value=""
              >
                <option disabled value="">
                  {t("استعادة في المحرر", "Restore into editor")}
                </option>
                {state.history.map((_entry, i) => (
                  <option
                    key={["current", "previous", "older", "fourth", "fifth"][i]}
                    value={i}
                  >
                    {i === 0
                      ? t("آخر حفظ", "Latest save")
                      : t(`قبل ${i}`, `Back ${i}`)}
                  </option>
                ))}
              </select>
            </div>
            <iframe
              className="h-72 w-full rounded border bg-white"
              sandbox=""
              srcDoc={`<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; img-src data:; form-action &apos;none&apos;; base-uri &apos;none&apos;">${html}`}
              title={t("معاينة محلية", "Local preview")}
            />
            <p>
              {publish
                ? t(
                    "النشر عام على حساب Vercel المرتبط وقد يُحسب من حصته. لن تُنشر التغييرات غير المحفوظة.",
                    "Public deployment uses your connected Vercel account and may consume quota. Save changes first."
                  )
                : t(
                    "يمكنك حفظ نسخ خاصة ومعاينتها. النشر العام وتوجيه النطاق موقوفان حاليًا.",
                    "You can save and preview private revisions. Public deployment and domain routing are paused."
                  )}{" "}
              <Link
                className="underline"
                href={connectorSettingsHref("vercel")}
              >
                Vercel
              </Link>
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                className={field}
                disabled={!publish || changed || !html || state.pending}
                onClick={() => run("DEPLOY")}
                type="button"
              >
                {t("نشر النسخة المحفوظة", "Publish saved revision")}
              </button>
              <button
                className={field}
                disabled={!publish || !domain || !state.deployment || changed}
                onClick={() => run("ROUTE")}
                type="button"
              >
                {t("تفعيل النطاق وHTTPS", "Enable domain and HTTPS")}
              </button>
              <button
                className={field}
                disabled={!state.deployment || changed}
                onClick={() => run("VERIFY")}
                type="button"
              >
                {t("تحقق من النشر والشهادة", "Verify release and TLS")}
              </button>
            </div>
          </>
        )}
        <p role="status">{busy ? t("جارٍ التنفيذ…", "Working…") : message}</p>
        {url && (
          <a
            className="underline"
            href={url}
            rel="noopener noreferrer"
            target="_blank"
          >
            {url}
          </a>
        )}
      </fieldset>
    </details>
  );
}
