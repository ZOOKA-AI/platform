"use client";

import { useEffect, useState } from "react";
import {
  enableReplyPush,
  inspectPush,
  PUSH_PREFERENCE,
  pushConsent,
  pushSupported,
  stopReplyPush,
} from "@/lib/notifications/push-client";

type Snapshot = Awaited<ReturnType<typeof inspectPush>>;

export function ReplyPush({ ar, id }: { ar: boolean; id: string }) {
  const [state, setState] = useState<Snapshot>(null);
  const [canStop, setCanStop] = useState(false);
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  useEffect(() => {
    let active = true;
    let revision = 0;
    async function refresh(event?: StorageEvent) {
      if (event?.key && event.key !== PUSH_PREFERENCE) {
        return;
      }
      const pending = ++revision;
      const check = id ? await inspectPush().catch(() => null) : null;
      if (!active || pending !== revision) {
        return;
      }
      setState(check);
      setCanStop(!!pushConsent() || !!check?.needsReset);
      if (!pushSupported()) {
        setLabel(
          ar
            ? "إشعارات الجهاز غير مدعومة هنا. على آيفون افتح زوكا من الشاشة الرئيسية."
            : "Device alerts unavailable here. On iPhone, open Zooka from the Home Screen."
        );
      } else if (!check) {
        setLabel(
          ar
            ? "إشعارات الجهاز غير متاحة حاليًا."
            : "Device notifications are currently unavailable."
        );
      } else if (check.needsReset) {
        setLabel(
          ar
            ? "يوجد اشتراك سابق على هذا الجهاز. أوقف الإشعارات أولًا ثم فعّلها لهذه المساحة."
            : "This device has a previous subscription. Stop notifications first, then enable them for this workspace."
        );
      } else if (Notification.permission === "denied") {
        setLabel(
          ar
            ? "السماح بالإشعارات متوقف من إعدادات المتصفح."
            : "Notifications are blocked in your browser settings."
        );
      } else {
        setLabel(
          check.enabled
            ? ar
              ? "مفعّلة لهذا الحساب والمساحة."
              : "On for this account and workspace."
            : ar
              ? "متوقفة لهذه المساحة."
              : "Off for this workspace."
        );
      }
    }
    refresh();
    window.addEventListener("storage", refresh);
    return () => {
      active = false;
      window.removeEventListener("storage", refresh);
    };
  }, [ar, id]);

  async function change(enable: boolean) {
    setBusy(true);
    try {
      if (enable && state) {
        await enableReplyPush(id, state.setup);
        setState({ ...state, enabled: true });
        setCanStop(true);
        setLabel(
          ar ? "تم تفعيل إشعارات الجهاز." : "Device notifications enabled."
        );
      } else if (!enable) {
        await stopReplyPush();
        setCanStop(false);
        if (state) {
          setState({ ...state, enabled: false, needsReset: false });
        }
        setLabel(
          ar ? "تم إيقاف إشعارات الجهاز." : "Device notifications stopped."
        );
      }
    } catch {
      setLabel(
        enable
          ? ar
            ? "تعذّر التفعيل. راجع إذن الإشعارات وحاول مجددًا."
            : "Could not enable. Check notification permission and retry."
          : ar
            ? "تعذّر تأكيد إلغاء الاشتراك. أعد المحاولة أو أوقف الإشعارات من المتصفح."
            : "Could not confirm unsubscription. Retry or block notifications in your browser."
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 border-t pt-3">
      <h3 className="text-sm font-medium">
        {ar ? "إشعارات الجهاز" : "Device notifications"}
      </h3>
      <p className="text-muted-foreground text-sm">
        {ar
          ? "تنبيه عام عند اكتمال الرد، حتى عند إغلاق الصفحة. لن يظهر نص المحادثة. يُفعّل لمساحة واحدة في هذا المتصفح."
          : "A private alert when a reply is ready, even after you close the page. No chat text is shown. One workspace per browser."}
      </p>
      <p className="text-sm" role="status">
        {label}
      </p>
      <div className="flex flex-wrap gap-2">
        {state &&
        !state.enabled &&
        !state.needsReset &&
        Notification.permission !== "denied" ? (
          <button
            className="hover:bg-muted min-h-11 rounded-lg border px-4 text-sm disabled:opacity-50"
            disabled={busy}
            onClick={() => change(true)}
            type="button"
          >
            {ar ? "تفعيل إشعارات الجهاز" : "Enable device notifications"}
          </button>
        ) : null}
        {canStop ? (
          <button
            className="hover:bg-muted min-h-11 rounded-lg border px-4 text-sm font-semibold disabled:opacity-50"
            disabled={busy}
            onClick={() => change(false)}
            type="button"
          >
            {ar ? "إيقاف إشعارات الجهاز" : "Stop device notifications"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
