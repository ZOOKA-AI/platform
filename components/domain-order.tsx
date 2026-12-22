"use client";
import { useState } from "react";

interface Offer {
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
}: {
  domain: string;
  site: string;
  lang: "ar" | "en";
  live: boolean;
}) {
  const [offer, setOffer] = useState<Offer>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const t = (ar: string, en: string) => (lang === "ar" ? ar : en);
  async function submit(operation: "REGISTER" | "RENEW", form?: FormData) {
    if (busy) {
      return;
    }
    setBusy(true);
    setStatus("");
    const confirm = !!form;
    try {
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
            product: { domain: domain.trim().toLowerCase(), operation, site },
          };
      const response = await fetch("/api/domains", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(order),
      });
      const data = await response.json();
      if (data.code === "CONFIRMED") {
        setStatus(
          `${t("أكد المسجل الطلب", "Registrar confirmed order")} ${data.result.orderId} · USD ${data.result.charged}`
        );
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
        confirm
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
        {t(
          "سنة واحدة من رصيد الحساب المرتبط",
          "One year from the linked account balance"
        )}
      </legend>
      <p>
        {t(
          "للنطاقات العادية com وnet وorg فقط. التجديد اليدوي يتطلب توقف التجديد التلقائي.",
          "Standard com, net and org only. Manual renewal requires auto-renew off."
        )}
      </p>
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
            {offer.account} · {offer.operation} · {offer.domain} · USD{" "}
            {offer.price} · ICANN USD {offer.icannFee}
          </strong>
          <p>
            {t(
              "العرض صالح لخمس دقائق. قد يضيف المسجّل رسومًا إلزامية أو ضرائب. لا يوجد سقف خصم مضمون من المزوّد.",
              "Five-minute quote. Registrar fees or taxes may apply. The provider does not guarantee a charge cap."
            )}
          </p>
          {live ? (
            <>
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
              <label>
                <input name="consent" required type="checkbox" />{" "}
                {t(
                  "أوافق على الخصم الفعلي من حساب Namecheap بما فيه الرسوم والضرائب، وعلى إرسال معلومات التسجيل لكل جهات اتصال النطاق عند الشراء.",
                  "I authorize a real Namecheap debit including fees and taxes and, for purchases, submission of my details for all domain contacts."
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
                "الدفع الفعلي متاح في الإنتاج فقط.",
                "Real payments require production."
              )}
            </p>
          )}
        </form>
      )}
      <p role="status">{busy ? t("جارٍ التحقق…", "Checking…") : status}</p>
    </fieldset>
  );
}
