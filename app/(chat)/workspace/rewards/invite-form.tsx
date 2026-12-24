"use client";

import { useActionState } from "react";

import { type InviteState, sendInviteAction } from "./actions";

const initial: InviteState = { status: "idle", message: "" };

/** Invitations are always user initiated: nothing leaves until this form is submitted. */
export function InviteForm({ lang }: { lang: "ar" | "en" }) {
  const [state, formAction, pending] = useActionState(
    sendInviteAction,
    initial
  );
  const ar = lang === "ar";
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <label
        className="text-foreground text-sm font-medium"
        htmlFor="recipients"
      >
        {ar ? "ادعُ أصدقاءك بالبريد" : "Invite friends by email"}
      </label>
      <textarea
        className="border-border bg-background w-full rounded-lg border px-3 py-2 text-sm"
        dir="ltr"
        id="recipients"
        name="recipients"
        placeholder="name@example.com, second@example.com"
        rows={2}
      />
      <input
        className="border-border bg-background w-full rounded-lg border px-3 py-2 text-sm"
        maxLength={400}
        name="note"
        placeholder={ar ? "رسالة قصيرة (اختياري)" : "Short note (optional)"}
      />
      <div className="flex items-center gap-3">
        <button
          className="rounded-lg bg-[#2E86AB] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          disabled={pending}
          type="submit"
        >
          {pending
            ? ar
              ? "جارٍ الإرسال…"
              : "Sending…"
            : ar
              ? "إرسال الدعوات"
              : "Send invitations"}
        </button>
        <span className="text-muted-foreground text-xs">
          {ar
            ? "حتى 5 عناوين، 10 دعوات يوميًا"
            : "Up to 5 addresses, 10 per day"}
        </span>
      </div>
      {state.message ? (
        <p
          className={
            state.status === "sent"
              ? "text-sm text-emerald-500"
              : "text-sm text-amber-500"
          }
        >
          {state.message}
          {state.detail?.length ? (
            <span className="text-muted-foreground block text-xs">
              {state.detail.join(" · ")}
            </span>
          ) : null}
        </p>
      ) : null}
    </form>
  );
}
