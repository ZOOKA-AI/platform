"use client";

import Link from "next/link";
import { useState } from "react";
import { useModelAvailability } from "@/components/ai-elements/use-model-availability";
import { chatModels } from "@/lib/ai/models";
import { registryModel } from "@/lib/ai/routing/registry";
import {
  messageUnits,
  TYPICAL_INPUT_TOKENS,
  TYPICAL_OUTPUT_TOKENS,
} from "@/lib/ai/usage-units";

export function ModelUsage({ ar, plan }: { ar: boolean; plan: string }) {
  const [input, setInput] = useState(String(TYPICAL_INPUT_TOKENS));
  const availability = useModelAvailability();
  const tokens = Number(input);
  const valid =
    Number.isSafeInteger(tokens) && tokens > 0 && tokens <= 1_000_000;
  function label(id: string) {
    if (registryModel(id)?.awaitingAccessVerification) {
      return ar ? "بانتظار التحقق من الإتاحة" : "Access unverified";
    }
    if (availability.failed) {
      return ar ? "تعذّر فحص الإعداد" : "Configuration unavailable";
    }
    if (!availability.ready) {
      return ar ? "جارٍ الفحص…" : "Checking…";
    }
    if (availability.needsCredit.has(id)) {
      return ar ? "يحتاج رصيد المزوّد" : "Provider credit needed";
    }
    if (availability.accessDenied.has(id)) {
      return ar ? "رفض المزوّد الوصول" : "Access denied";
    }
    if (availability.coolingDown.has(id)) {
      return ar ? "متوقف مؤقتًا" : "Temporarily paused";
    }
    if (availability.unavailable.has(id)) {
      return ar ? "غير متاح" : "Unavailable";
    }
    return ar
      ? "راجع صلاحية الخطة في المبدّل"
      : "Check plan access in the picker";
  }
  return (
    <details className="mb-6 rounded-2xl border p-4">
      <summary className="cursor-pointer py-2 font-medium">
        {ar
          ? "النماذج وتقدير وحدات الرسائل"
          : "Models & estimated message units"}
      </summary>
      <p className="text-muted-foreground my-3 text-sm">
        {ar
          ? "التقدير يشمل سجل المحادثة، بحد أدنى للمدخلات"
          : "Estimate includes history, with a minimum input of"}{" "}
        {TYPICAL_INPUT_TOKENS}{" "}
        {ar ? "توكن وردّ افتراضي من" : "tokens and a sample reply of"}{" "}
        {TYPICAL_OUTPUT_TOKENS}{" "}
        {ar
          ? "توكن. لا تُرسل طلبات توليد من هنا."
          : "tokens. No generation requests are sent here."}
      </p>
      <label className="flex flex-wrap items-center gap-3 text-sm">
        {ar ? "عدد توكنز الإدخال" : "Input tokens"}
        <input
          className="max-w-full rounded-lg border p-2"
          max={1_000_000}
          min={1}
          onChange={(e) => setInput(e.target.value)}
          type="number"
          value={input}
        />
      </label>
      {!valid && (
        <p role="alert">
          {ar
            ? "أدخل عددًا صحيحًا بين ١ ومليون."
            : "Enter a whole number between 1 and 1,000,000."}
        </p>
      )}
      <ul className="my-4 divide-y">
        {chatModels.map((model) => (
          <li
            className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
            key={model.id}
          >
            <div>
              <bdi className="font-medium">{model.name}</bdi>
              <small className="text-muted-foreground block">
                {label(model.id)}
              </small>
            </div>
            <strong>
              {valid ? messageUnits(model.id, tokens, plan) : "—"}{" "}
              {ar ? "وحدة" : "units"}
            </strong>
          </li>
        ))}
      </ul>
      <Link
        className="text-sm underline"
        href="/?panel=models"
        prefetch={false}
      >
        {ar ? "فتح مبدّل النماذج" : "Open model picker"}
      </Link>
    </details>
  );
}
