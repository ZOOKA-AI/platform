"use client";
import { useState } from "react";

import { launchRegistration } from "@/lib/domains/launch";

async function requestStep(payload: object) {
  const response = await fetch("/api/domains", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return response.json();
}
interface Offer {
  years: 1 | 2 | 10;
  price: string;
  icannFee: string;
  domain: string;
  operation: "REGISTER" | "RENEW";
  account: string;
  expires: number;
  id: string;
}
const fields = [
  ["FirstName", "الاسم الأول", "First name"],
  ["LastName", "اسم العائلة", "Last name"],
  ["Address1", "العنوان", "Address"],
  ["City", "المدينة", "City"],
  ["StateProvince", "الإمارة أو الولاية", "State or province"],
  ["PostalCode", "الرمز البريدي", "Postal code"],
  ["Country", "رمز البلد مثل AE", "Country code e.g. AE"],
  ["Phone", "رقم الهاتف مثل ‎+971.501234567", "Phone e.g. +971.501234567"],
  ["EmailAddress", "البريد الإلكتروني", "Email"],
];
export function DomainOrder({
  domain,
  site,
  lang,
  live,
  initialYears = 1,
  launch = false,
}: {
  domain: string;
  site: string;
  lang: "ar" | "en";
  live: boolean;
  initialYears?: 1 | 2 | 10;
  launch?: boolean;
}) {
  const [years, setYears] = useState<1 | 2 | 10>(initialYears);
  const [activation, setActivation] = useState("");
  const [offer, setOffer] = useState<Offer>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const t = (ar: string, en: string) => (lang === "ar" ? ar : en);
  async function submit(operation: "REGISTER" | "RENEW", form?: FormData) {
    if (busy || (form && !live)) {
      return;
    }
    setBusy(true);
    setStatus("");
    let charging = false;
    let version: number | undefined;
    setActivation("");
    try {
      if (launch && operation === "REGISTER" && form?.get("launch") === "on") {
        const check = await requestStep({
          action: "SITE",
          id: site,
          command: { action: "PREFLIGHT" },
        });
        if (check.code !== "PREPARED" || !Number.isInteger(check.version)) {
          setStatus(
            t(
              "لم نرسل طلب الدفع. احفظ الموقع وتحقق من اتصال الاستضافة.",
              "Payment not submitted. Save the site and check hosting."
            ) +
              " " +
              (check.code ?? "")
          );
          return;
        }
        version = check.version;
      }
      const order = form
        ? {
            action: "CONFIRM_ORDER",
            offer,
            acceptRealCharge: form.get("consent") === "on",
            confirmDomain: form.get("domain"),
            contact:
              operation === "REGISTER"
                ? Object.fromEntries(
                    fields.map(([name]) => [name, form.get(name)])
                  )
                : undefined,
          }
        : {
            action: "PRICE",
            product: {
              domain: domain.trim().toLowerCase(),
              operation,
              site,
              years: operation === "REGISTER" ? years : 1,
            },
          };
      charging = !!form;
      const response = await fetch("/api/domains", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(order),
      });
      const data = await response.json();
      if (response.ok && data.code === "CONFIRMED") {
        setOffer(undefined);
        const renewal =
          operation === "RENEW"
            ? ""
            : t(" · التجديد التلقائي ", " · Auto-renew ") +
              (data.autoRenew === true
                ? t("مفعّل", "on")
                : data.autoRenew === false
                  ? t("متوقف", "off")
                  : t("غير مؤكد", "unconfirmed"));
        const privacy =
          operation === "REGISTER" && offer?.domain.endsWith(".com")
            ? t(" · خصوصية النطاق ", " · Domain privacy ") +
              (data.privacy === true
                ? t("مفعّلة", "enabled")
                : data.privacy === false
                  ? t("متوقفة", "disabled")
                  : t("غير مؤكدة", "unconfirmed"))
            : "";
        setStatus(
          `${t("أكد المسجل الطلب", "Registrar confirmed order")} ${data.result.orderId} · USD ${data.result.charged}${renewal}${privacy}`
        );
        if (
          version !== undefined &&
          offer &&
          data.result.domain === offer.domain
        ) {
          try {
            const url = await launchRegistration(
              site,
              offer.domain,
              version,
              requestStep,
              setActivation
            );
            setActivation(url);
          } catch {
            setActivation(
              (step) =>
                step +
                " · " +
                t(
                  "النشر غير مؤكد. راجع محرر الموقع ولا تكرر الدفع.",
                  "Publishing unconfirmed. Check the site editor. Do not pay again."
                )
            );
          }
        }
      } else if (
        data.code === "RECONCILE" ||
        data.code === "DUPLICATE_OR_STALE"
      ) {
        setStatus(
          t(
            "لا تكرر الطلب. راجع سجل المسجّل قبل أي عملية أخرى.",
            "Do not repeat. Reconcile with the registrar first."
          )
        );
      } else if (!response.ok) {
        setStatus(
          `${t("تعذر إتمام الطلب. راجع الحساب والسعر والبيانات.", "Review account, price and details.")} ${data.code}`
        );
      }
      setOffer(data.offer);
    } catch {
      setOffer(undefined);
      setStatus(
        charging
          ? t(
              "النتيجة غير مؤكدة. لا تكرر الدفع.",
              "Unknown outcome. Do not repeat payment."
            )
          : t("تعذر التسعير.", "Could not quote.")
      );
    } finally {
      setBusy(false);
    }
  }
  const style = "rounded border p-2 disabled:opacity-50";
  return (
    <fieldset className="grid gap-3 rounded border p-3" disabled={busy}>
      <legend>
        Namecheap ·{" "}
        {live
          ? t(
              "خصم واحد من رصيد الحساب المرتبط، بدون تقسيط",
              "Single debit from linked balance, no installments"
            )
          : t("الأسعار التقديرية فقط", "Estimates only")}
      </legend>
      <p>
        {t(
          "للنطاقات العادية com وnet وorg فقط. التجديد اليدوي يتطلب توقف التجديد التلقائي.",
          "Standard com, net and org only. Manual renewal requires auto-renew off."
        )}
      </p>
      {domain.trim().toLowerCase().endsWith(".com") && (
        <label>
          {t("مدة التسجيل", "Registration term")}{" "}
          <select
            className={style}
            onChange={(e) => {
              setYears(
                e.target.value === "10" ? 10 : e.target.value === "2" ? 2 : 1
              );
              setOffer(undefined);
              setStatus("");
            }}
            value={years}
          >
            <option value="1">{t("سنة", "1 year")}</option>
            <option value="2">{t("سنتان", "2 years")}</option>
            <option value="10">{t("عشر سنوات", "10 years")}</option>
          </select>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {(["REGISTER", "RENEW"] as const).map((op) => (
          <button
            className={style}
            key={op}
            onClick={() => submit(op)}
            type="button"
          >
            {op === "REGISTER"
              ? t("سعر التسجيل", "Registration quote")
              : t("سعر التجديد", "Renewal quote")}
          </button>
        ))}
      </div>
      {offer && (
        <form
          className="grid gap-3"
          key={offer.id}
          onSubmit={(e) => {
            e.preventDefault();
            submit(offer.operation, new FormData(e.currentTarget));
          }}
        >
          <strong dir="ltr">
            {offer.account} · {offer.operation} · {offer.domain} · {offer.years}{" "}
            yr · USD {offer.price}/yr + ICANN USD {offer.icannFee}/yr ·{" "}
            {t("تقدير", "Estimate")} USD{" "}
            {(
              (Number(offer.price) + Number(offer.icannFee)) *
              offer.years
            ).toFixed(2)}
          </strong>
          <p>
            {t(
              "العرض صالح لخمس دقائق. قد يضيف المسجّل رسومًا إلزامية أو ضرائب. لا يوجد سقف خصم مضمون من المزوّد.",
              "Five-minute quote. Registrar fees or taxes may apply. The provider does not guarantee a charge cap."
            )}
          </p>
          {live ? (
            <>
              {offer.operation === "REGISTER" &&
                offer.domain.endsWith(".com") && (
                  <p>
                    {t(
                      "سنطلب خصوصية بيانات المالك مجانًا. يعرض الإيصال حالة التجديد التلقائي من المسجّل ولا يغيّرها.",
                      "Free domain privacy will be requested. The receipt reports the registrar’s auto-renew setting without changing it."
                    )}
                  </p>
                )}
              {offer.operation === "REGISTER" && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {fields.map(([key, ar, en]) => (
                    <label className="grid" key={key}>
                      {t(ar, en)}
                      <input
                        className={style}
                        name={key}
                        required
                        type={key === "EmailAddress" ? "email" : "text"}
                      />
                    </label>
                  ))}
                </div>
              )}
              <label className="grid">
                {t("اكتب النطاق للتأكيد", "Type the domain to confirm")}
                <input
                  autoComplete="off"
                  className={style}
                  dir="ltr"
                  name="domain"
                  required
                />
              </label>
              {launch && offer.operation === "REGISTER" && (
                <label>
                  <input name="launch" type="checkbox" />{" "}
                  {t(
                    "بعد التسجيل انشر آخر نسخة محفوظة للعامة، واضبط DNS الفارغ واربط النطاق وتحقق من HTTPS. اترك الصفحة مفتوحة.",
                    "After registration publish the saved site publicly, set up empty DNS, link and check HTTPS. Keep this page open."
                  )}
                </label>
              )}
              <label>
                <input name="consent" required type="checkbox" />{" "}
                {t(
                  "أوافق على خصم المدة كاملة دفعة واحدة من حساب Namecheap بما فيه الرسوم والضرائب، وعلى إرسال معلومات التسجيل لكل جهات اتصال النطاق عند الشراء.",
                  "I authorize a single full-term Namecheap debit including fees and taxes and, for purchases, submission of my details for all domain contacts."
                )}
              </label>
              <button className={style} type="submit">
                {offer.operation === "REGISTER"
                  ? t("دفع وتسجيل الآن", "Pay and register now")
                  : t("دفع وتجديد الآن", "Pay and renew now")}
              </button>
            </>
          ) : (
            <p>
              {t(
                "التسجيل والتجديد موقوفان حاليًا. لا يتم خصم أي مبلغ.",
                "Registration and renewal are paused. No payment will be taken."
              )}
            </p>
          )}
        </form>
      )}
      <p role="status">
        {status} {busy && t("جارٍ التحقق…", "Checking…")} {activation}
      </p>
    </fieldset>
  );
}
