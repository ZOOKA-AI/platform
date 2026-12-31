import { verifyOrphansAssertion } from "@/lib/ai/orphans/auth";
import { orphansRequest, readOrphansBody } from "@/lib/ai/orphans/protocol";
import { runOrphansRequest } from "@/lib/ai/orphans/run";
import { getOrphansAgentStore } from "@/lib/db/orphans-agent";

import { getPlatformOrphansBinding } from "@/lib/orphans/bridge-binding";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const error = (text: string, status: number) =>
  Response.json({ type: "error", text }, { status, headers });

export async function POST(request: Request) {
  if (
    process.env.VERCEL_ENV &&
    getPlatformOrphansBinding()?.platformOrigin !== new URL(request.url).origin
  ) {
    return error("عنوان النشر غير مرتبط بخدمة ذكر.", 403);
  }
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) {
    return error("تسجيل الدخول إلى خدمة ذكر مطلوب.", 401);
  }
  if (
    request.headers.get("content-type")?.split(";")[0].trim() !==
    "application/json"
  ) {
    return error("صيغة الطلب غير مدعومة.", 415);
  }
  const raw = await readOrphansBody(request).catch(() => null);
  if (raw === null) {
    return error("تعذرت قراءة الطلب بالحجم المسموح.", 413);
  }
  const subject = verifyOrphansAssertion(auth, raw);
  if (!subject) {
    return error("انتهت صلاحية طلب الجلسة. أعد المحاولة من صفحة الخدمة.", 401);
  }
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return error("تحقق من صيغة الطلب.", 400);
  }
  const body = orphansRequest.safeParse(input);
  if (!body.success) {
    return error("تحقق من تفاصيل الطلب.", 400);
  }
  const store = await getOrphansAgentStore(subject).catch(() => null);
  if (!store) {
    return error("خدمة المحادثة غير متاحة لهذا الحساب حاليًا.", 403);
  }
  const revalidate = async () => {
    request.signal.throwIfAborted();
    if (verifyOrphansAssertion(auth, raw) !== subject) {
      throw new Error("expired");
    }
    const current = await getOrphansAgentStore(subject);
    if (
      current.organizationId !== store.organizationId ||
      current.userId !== store.userId
    ) {
      throw new Error("membership_changed");
    }
  };
  const encoder = new TextEncoder();
  const cancelled = new AbortController();
  const signal = AbortSignal.any([
    request.signal,
    cancelled.signal,
    AbortSignal.timeout(55_000),
  ]);
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (value: Record<string, unknown>) => {
        if (!cancelled.signal.aborted) {
          controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
        }
      };
      try {
        await runOrphansRequest(body.data, store, revalidate, emit, signal);
      } catch {
        emit({
          type: "error",
          text: "تعذّر إكمال الطلب. راجع سجل المحادثة قبل إعادة تنفيذ أي إجراء.",
        });
      } finally {
        if (!cancelled.signal.aborted) {
          emit({ type: "done" });
          controller.close();
        }
      }
    },
    cancel() {
      cancelled.abort();
    },
  });
  return new Response(stream, {
    headers: {
      ...headers,
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "X-Accel-Buffering": "no",
    },
  });
}
