"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const statuses = ["draft", "sent", "awaiting_reply"] as const;
const labels = {
  draft: "مسودة",
  sent: "أُرسل",
  awaiting_reply: "بانتظار الرد",
};
const quoteSchema = z.object({
  id: z.uuid(),
  title: z.string().trim().min(1).max(120),
  status: z.enum(statuses),
});
const savedQuotesSchema = z.array(quoteSchema).max(100);
type Quote = z.infer<typeof quoteSchema>;

export function QuoteTracker({ storageKey }: { storageKey: string }) {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [followUp, setFollowUp] = useState<Quote | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      setQuotes(raw ? savedQuotesSchema.parse(JSON.parse(raw)) : []);
    } catch {
      setError("تعذّرت قراءة عروض الأسعار من المتصفح.");
    }
  }, [storageKey]);

  function save(next: Quote[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setQuotes(next);
      setError("");
      return true;
    } catch {
      setError("تعذّر حفظ التغيير في هذا المتصفح.");
      return false;
    }
  }

  function addQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quotes || quotes.length >= 100) {
      return;
    }
    const form = event.currentTarget;
    const result = quoteSchema.safeParse({
      id: crypto.randomUUID(),
      title: new FormData(form).get("title"),
      status: "draft",
    });
    if (result.success && save([result.data, ...quotes])) {
      form.reset();
    }
  }

  return (
    <section className="space-y-5">
      <p className="text-muted-foreground text-sm">
        تُحفظ القائمة في هذا المتصفح لهذا الحساب ومساحة العمل.
      </p>
      {error && <p role="alert">{error}</p>}
      {quotes && (
        <>
          <form className="space-y-2" onSubmit={addQuote}>
            <label className="block text-sm font-medium" htmlFor="quote-title">
              اسم عرض السعر
            </label>
            <div className="flex flex-wrap gap-2">
              <Input
                className="min-w-48 flex-1"
                id="quote-title"
                maxLength={120}
                name="title"
                required
              />
              <Button disabled={quotes.length >= 100} type="submit">
                إضافة عرض
              </Button>
            </div>
            {quotes.length >= 100 && (
              <p className="text-muted-foreground text-sm">
                وصلت القائمة إلى 100 عرض. احذف عرضًا لإضافة آخر.
              </p>
            )}
          </form>
          {quotes.length === 0 && (
            <p className="text-sm">لا توجد عروض محفوظة.</p>
          )}
          <ul className="space-y-2">
            {quotes.map((quote) => (
              <li
                className="flex flex-wrap items-center gap-3 rounded-lg border p-3"
                key={quote.id}
              >
                <span className="min-w-40 flex-1 break-words" dir="auto">
                  {quote.title}
                </span>
                <select
                  aria-label={`حالة ${quote.title}`}
                  className="bg-background rounded-md border px-2 py-2 text-sm"
                  onChange={(event) => {
                    const result = quoteSchema.shape.status.safeParse(
                      event.target.value
                    );
                    if (result.success) {
                      const status = result.data;
                      save(
                        quotes.map((item) =>
                          item.id === quote.id ? { ...item, status } : item
                        )
                      );
                    }
                  }}
                  value={quote.status}
                >
                  {statuses.map((status) => (
                    <option key={status} value={status}>
                      {labels[status]}
                    </option>
                  ))}
                </select>
                {quote.status !== "draft" && (
                  <Button
                    onClick={() => setFollowUp(quote)}
                    type="button"
                    variant="outline"
                  >
                    تجهيز متابعة
                  </Button>
                )}
                <Button
                  aria-label={`حذف ${quote.title} من القائمة`}
                  onClick={() => {
                    if (
                      save(quotes.filter((item) => item.id !== quote.id)) &&
                      followUp?.id === quote.id
                    ) {
                      setFollowUp(null);
                    }
                  }}
                  type="button"
                  variant="ghost"
                >
                  حذف
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {followUp && (
        <div className="space-y-2 rounded-lg border p-3">
          <label className="block font-medium" htmlFor="quote-follow-up">
            مسودة رسالة المتابعة
          </label>
          <textarea
            className="bg-background w-full rounded-md border p-3 text-sm"
            defaultValue={`مرحبًا، أتابع معكم بخصوص عرض السعر «${followUp.title}». يسعدني الرد على أي استفسار أو مناقشة التعديلات المطلوبة. شكرًا لكم.`}
            id="quote-follow-up"
            key={followUp.id}
            rows={4}
          />
        </div>
      )}
      <Link className="text-sm underline" href="/workspace/documents">
        مستندات المساحة
      </Link>
    </section>
  );
}
