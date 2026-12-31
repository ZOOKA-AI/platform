"use client";

import { useRef, useState } from "react";

/** A private in-workspace task request. No message is sent to external channels. */
export function AgentRequestPanel({
  agentId,
  lang,
}: {
  agentId: string;
  lang: "ar" | "en";
}) {
  const ar = lang === "ar";
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const sending = useRef(false);

  async function submit() {
    if (sending.current || receipt || uncertain || !instruction.trim()) {
      return;
    }
    sending.current = true;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(
        `/api/agents/registry/${encodeURIComponent(agentId)}/requests`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ instruction: instruction.trim() }),
        }
      );
      const data = await response.json().catch(() => null);
      if (
        response.status === 201 &&
        data?.status === "queued_for_approval" &&
        typeof data.taskId === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          data.taskId
        )
      ) {
        setReceipt(data.taskId);
        setNotice(
          ar
            ? "تم حفظ المهمة لتنتظر الموافقة. لم تُشغَّل بعد."
            : "Task queued for approval. It has not run yet."
        );
        return;
      }
      setUncertain(response.status >= 500 || response.ok);
      setNotice(
        data?.error === "tenant_scope_required"
          ? ar
            ? "إرسال المهام الجديدة غير متاح حتى تفعيل عزل مساحة العمل."
            : "New requests require workspace isolation to be enabled."
          : ar
            ? "لم يتم التأكد من حفظ المهمة. راجع السجل قبل إعادة المحاولة."
            : "Task creation was not confirmed. Check history before retrying."
      );
    } catch {
      setUncertain(true);
      setNotice(
        ar
          ? "الاتصال غير مؤكد. راجع السجل قبل إعادة المحاولة."
          : "Connection uncertain. Check history before retrying."
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <details className="rounded border p-2 text-xs">
      <summary className="min-h-10 cursor-pointer font-medium">
        {ar ? "طلب مهمة من الوكيل داخل زوكا" : "Request a task in ZOOKA"}
      </summary>
      <p className="text-muted-foreground mb-2">
        {ar
          ? "يعمل الوكيل بأدواته المخصصة فقط، والمهمة تحتاج موافقة قبل التشغيل. لا تضع كلمات مرور أو مفاتيح."
          : "The agent uses its assigned tools only. The task requires approval before running. Do not enter credentials."}
      </p>
      <textarea
        aria-label={ar ? "تعليمات المهمة" : "Task instructions"}
        className="min-h-16 w-full rounded border p-2"
        disabled={busy || !!receipt}
        maxLength={8000}
        onChange={(event) => setInstruction(event.target.value)}
        value={instruction}
      />
      <button
        className="min-h-11 rounded border px-3"
        disabled={busy || !!receipt || uncertain || !instruction.trim()}
        onClick={submit}
        type="button"
      >
        {ar ? "حفظ طلب المهمة للموافقة" : "Queue task for approval"}
      </button>
      {notice ? <p role="status">{notice}</p> : null}
      {uncertain ? (
        <div className="space-y-2">
          <a className="underline" href="/workspace/commander">
            {ar ? "راجع سجل المهام أولًا" : "Check task history first"}
          </a>
          <button
            className="block min-h-11 underline"
            onClick={() => setUncertain(false)}
            type="button"
          >
            {ar
              ? "راجعت السجل، أريد إعادة المحاولة"
              : "I checked history; allow a retry"}
          </button>
        </div>
      ) : null}
      {receipt ? (
        <div className="space-y-2">
          <p className="break-all" dir="ltr">
            {receipt}
          </p>
          <a className="underline" href="/workspace/commander">
            {ar ? "فتح لوحة المهام والموافقات" : "Open tasks and approvals"}
          </a>
          <button
            className="block min-h-11 underline"
            onClick={() => {
              setInstruction("");
              setReceipt(null);
              setNotice("");
            }}
            type="button"
          >
            {ar ? "طلب جديد" : "New request"}
          </button>
        </div>
      ) : null}
    </details>
  );
}
