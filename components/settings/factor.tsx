"use client";

import { useState } from "react";
import { changeFactor } from "@/lib/settings/factor-action";

export function PasswordFactor({
  enabled,
  ar,
}: {
  enabled: boolean;
  ar: boolean;
}) {
  const [active, setActive] = useState(enabled);
  const [setup, setSetup] = useState<{
    proof: string;
    recovery: string;
    secret: string;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const input =
    "mt-1 block min-h-11 w-full rounded-lg border bg-transparent px-2";
  return (
    <details className="text-sm">
      <summary className="cursor-pointer py-2">
        {ar ? "التحقق بخطوتين لدخول كلمة المرور" : "Two-step password login"} ·{" "}
        {active ? (ar ? "مفعّل" : "On") : ar ? "متوقف" : "Off"}
      </summary>
      <p>
        {ar
          ? "تظل طرق الدخول الأخرى خاضعة لإعدادات مزوّدها."
          : "Other sign-in methods use their provider’s security settings."}
      </p>
      <form
        className="grid min-w-0 gap-3 py-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = new FormData(form);
          setBusy(true);
          setFailed(false);
          try {
            const result = await changeFactor(
              active ? "disable" : setup ? "enable" : "begin",
              String(data.get("password") ?? ""),
              String(data.get("code") ?? ""),
              setup?.proof ?? ""
            );
            if (!result) {
              setFailed(true);
              return;
            }
            if (result.state === "setup") {
              setSetup(result);
            } else {
              setActive(result.state === "enabled");
              setSetup(null);
              form.reset();
            }
          } catch {
            setFailed(true);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          {ar ? "كلمة المرور الحالية" : "Current password"}
          <input
            autoComplete="current-password"
            className={input}
            name="password"
            required
            type="password"
          />
        </label>
        {setup && (
          <>
            <p>
              {ar
                ? "أدخل المفتاح في تطبيق المصادقة خلال خمس دقائق. لا تشاركه."
                : "Enter this key in your authenticator within five minutes. Keep it private."}
            </p>
            <code className="break-all" dir="ltr">
              {setup.secret}
            </code>
            <p>
              {ar
                ? "احفظ رمز الاسترداد خارج الجهاز. استخدامه يلغي التحقق بخطوتين."
                : "Store this recovery code offline. Using it resets two-step verification."}
            </p>
            <code className="break-all" dir="ltr">
              {setup.recovery}
            </code>
            <label>
              <input required type="checkbox" />{" "}
              {ar ? "حفظت رمز الاسترداد" : "I saved the recovery code"}
            </label>
          </>
        )}
        {(active || setup) && (
          <label>
            {ar ? "رمز المصادقة" : "Authenticator code"}
            <input
              autoComplete="one-time-code"
              className={input}
              dir="ltr"
              maxLength={32}
              name="code"
              required
              type="password"
            />
          </label>
        )}
        {active && (
          <label>
            <input required type="checkbox" />{" "}
            {ar
              ? "أؤكد إيقاف التحقق بخطوتين"
              : "Confirm disabling two-step login"}
          </label>
        )}
        <button
          className="min-h-11 rounded-lg border"
          disabled={busy}
          type="submit"
        >
          {active
            ? ar
              ? "إيقاف"
              : "Disable"
            : setup
              ? ar
                ? "تأكيد التفعيل"
                : "Confirm activation"
              : ar
                ? "بدء الإعداد"
                : "Set up"}
        </button>
        {setup && (
          <button
            disabled={busy}
            onClick={(e) => {
              e.currentTarget.form?.reset();
              setSetup(null);
            }}
            type="button"
          >
            {ar ? "إلغاء" : "Cancel"}
          </button>
        )}
        {failed && (
          <p role="alert">
            {ar
              ? "تعذّر التنفيذ. تحقّق من البيانات أو أعد الإعداد."
              : "Could not complete. Check your details or restart setup."}
          </p>
        )}
      </form>
    </details>
  );
}
