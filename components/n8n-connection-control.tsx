"use client";

import { useEffect, useId, useState } from "react";
import { ConfirmDestructiveAction } from "@/components/confirm-destructive-action";
import { Button } from "@/components/ui/button";

export function N8nConnectionControl({
  canConnect,
  canManage,
  lang,
}: {
  canConnect: boolean;
  canManage: boolean;
  lang: "ar" | "en";
}) {
  const isArabic = lang === "ar";
  const formId = useId();
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [savedUrl, setSavedUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/integrations/n8n")
      .then((response) => {
        if (!response.ok) {
          throw new Error("n8n_status_unavailable");
        }
        return response.json();
      })
      .then((data) => {
        if (!active || !data) {
          return;
        }
        setConnected(Boolean(data.connected));
        setSavedUrl(data.baseUrl ?? null);
      })
      .catch(() => {
        if (active) {
          setLoadError(true);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const save = async () => {
    if (busy || !baseUrl.trim() || apiKey.trim().length < 20) {
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/integrations/n8n", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ baseUrl, apiKey }),
      });
      const data = (await response.json()) as {
        connected?: boolean;
        baseUrl?: string;
        workflowCount?: number;
        error?: string;
      };
      if (!response.ok || !data.connected) {
        setError(
          data.error === "upgrade_required"
            ? isArabic
              ? "تعذّر بدء الربط. حدّث الصفحة وتحقق من صلاحياتك في مساحة العمل."
              : "Could not start the connection. Refresh the page and check your workspace permissions."
            : data.error === "unauthorized"
              ? isArabic
                ? "المفتاح مرفوض من السيرفر (401). تأكد من المفتاح."
                : "The server rejected the key (401)."
              : data.error === "unreachable"
                ? isArabic
                  ? "تعذّر الوصول للسيرفر. راجع الرابط."
                  : "Could not reach the server. Check the URL."
                : isArabic
                  ? "تعذّر الحفظ. راجع البيانات."
                  : "Could not save. Check the details."
        );
        return;
      }
      setConnected(true);
      setSavedUrl(data.baseUrl ?? baseUrl);
      setApiKey("");
      setReplacing(false);
      setMessage(
        isArabic
          ? "تم الربط بنجاح. الوكيل يقدر يشغّل الـworkflows على سيرفرك."
          : "Connected. The agent can now trigger workflows on your server."
      );
    } catch {
      setError(isArabic ? "خطأ في الشبكة." : "Network error.");
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/integrations/n8n", {
        method: "DELETE",
      });
      if (!response.ok) {
        setError(
          isArabic
            ? "تعذّر الفصل. أعد المحاولة."
            : "Could not disconnect. Try again."
        );
        return;
      }
      setConnected(false);
      setSavedUrl(null);
      setMessage(isArabic ? "تم فصل السيرفر." : "Server disconnected.");
    } catch {
      setError(isArabic ? "خطأ في الشبكة." : "Network error.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {loading ? (
        <p className="text-muted-foreground text-sm" role="status">
          {isArabic ? "جارٍ تحميل الاتصال…" : "Loading connection…"}
        </p>
      ) : loadError ? (
        <p className="text-destructive text-sm" role="alert">
          {isArabic
            ? "تعذّر تحميل حالة الاتصال. حدّث الصفحة للمحاولة مجددًا."
            : "Could not load the connection status. Refresh the page to try again."}
        </p>
      ) : connected && !replacing ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm">
            <span className="font-medium">
              {isArabic ? "متصل:" : "Connected:"}
            </span>{" "}
            <span className="font-mono text-xs break-all">{savedUrl}</span>
          </p>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {canConnect && (
                <Button
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => {
                    setBaseUrl(savedUrl ?? "");
                    setError("");
                    setMessage("");
                    setReplacing(true);
                  }}
                  type="button"
                  variant="outline"
                >
                  {isArabic ? "إعادة ربط السيرفر" : "Reconnect server"}
                </Button>
              )}
              <ConfirmDestructiveAction
                confirmLabel={isArabic ? "فصل" : "Disconnect"}
                description={
                  isArabic
                    ? "سيُزال اتصال n8n الذي أضفته إلى حسابك."
                    : "The n8n connection you added to your account will be removed."
                }
                disabled={busy}
                lang={lang}
                onConfirm={() => {
                  disconnect();
                }}
                title={isArabic ? "فصل سيرفر n8n؟" : "Disconnect n8n server?"}
              >
                <Button
                  className="min-h-11"
                  disabled={busy}
                  variant="destructive"
                >
                  {isArabic ? "فصل" : "Disconnect"}
                </Button>
              </ConfirmDestructiveAction>
            </div>
          )}
        </div>
      ) : canManage && canConnect ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="grid gap-1.5">
            <label className="text-sm font-medium" htmlFor={`${formId}-url`}>
              {isArabic ? "رابط سيرفر n8n" : "n8n server URL"}
            </label>
            <input
              className="min-h-11 w-full rounded-md border bg-transparent px-3 text-base"
              dir="ltr"
              id={`${formId}-url`}
              inputMode="url"
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder="https://your-instance.n8n.cloud"
              required
              value={baseUrl}
            />
          </div>
          <div className="grid gap-1.5">
            <label className="text-sm font-medium" htmlFor={`${formId}-key`}>
              {isArabic ? "مفتاح API" : "API key"}
            </label>
            <p className="text-muted-foreground text-xs" id={`${formId}-hint`}>
              {isArabic
                ? "في n8n، افتح الإعدادات ثم n8n API وأنشئ مفتاحًا."
                : "In n8n, open Settings, then n8n API, and create a key."}
            </p>
            <input
              aria-describedby={`${formId}-hint`}
              autoComplete="off"
              className="min-h-11 w-full rounded-md border bg-transparent px-3 font-mono text-base"
              dir="ltr"
              id={`${formId}-key`}
              onChange={(event) => setApiKey(event.target.value)}
              required
              type="password"
              value={apiKey}
            />
          </div>
          {replacing && (
            <p className="text-muted-foreground text-xs">
              {isArabic
                ? "يبقى الاتصال الحالي محفوظًا إلى أن ينجح التحقق من المفتاح الجديد."
                : "The current connection stays saved until the new key passes verification."}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              className="min-h-11 self-start"
              disabled={busy || !baseUrl.trim() || apiKey.trim().length < 20}
              type="submit"
            >
              {busy
                ? isArabic
                  ? "جارٍ التحقق…"
                  : "Verifying…"
                : isArabic
                  ? replacing
                    ? "تحقق وحدّث الربط"
                    : "تحقق واربط"
                  : replacing
                    ? "Verify and reconnect"
                    : "Verify and connect"}
            </Button>
            {replacing && (
              <Button
                disabled={busy}
                onClick={() => {
                  setReplacing(false);
                  setApiKey("");
                  setError("");
                }}
                type="button"
                variant="ghost"
              >
                {isArabic ? "إلغاء" : "Cancel"}
              </Button>
            )}
          </div>
        </form>
      ) : (
        <p className="text-muted-foreground text-sm">
          {canManage
            ? isArabic
              ? "الربط غير متاح لهذه المساحة الآن. حدّث الصفحة أو راجع مسؤول المساحة."
              : "Connections are unavailable for this workspace right now. Refresh the page or contact a workspace admin."
            : isArabic
              ? "سجّل الدخول لربط حساب n8n الخاص بك."
              : "Sign in to connect your own n8n account."}
        </p>
      )}
      {message ? (
        <p className="text-xs text-green-600" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
