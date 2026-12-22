import { NextResponse } from "next/server";
import { z } from "zod";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { checkRegistrarDomain, normalizeDomain } from "@/lib/domains/registrar";

const domainSchema = z
  .object({
    action: z.enum([
      "CHECK",
      "PURCHASE",
      "RENEW",
      "TEST_REGISTER",
      "TEST_RENEW",
      "CHALLENGE",
      "LINK",
    ]),
    domainName: z.string().trim().min(3).max(253),
    projectId: z.string().uuid().optional(),
  })
  .strict();

export async function POST(request: Request) {
  try {
    const context = await getWorkspaceContext();
    if (!context || context.user.type === "guest") {
      return NextResponse.json({ error: "غير مصرح بالوصول" }, { status: 401 });
    }
    const body = await request.json().catch(() => null);
    const list = z
      .object({ action: z.literal("LIST") })
      .strict()
      .safeParse(body);
    if (list.success) {
      if (!["owner", "admin"].includes(context.role)) {
        return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 });
      }
      const { manageDomain } = await import("@/lib/domains/manage");
      return await manageDomain(
        context.organizationId,
        context.user.id,
        "LIST",
        ""
      );
    }
    const parsed = domainSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
    }
    const domain = normalizeDomain(parsed.data.domainName);
    if (!domain) {
      return NextResponse.json(
        { error: "أدخل اسم نطاق فقط، دون رابط أو مسار" },
        { status: 400 }
      );
    }
    const { action, projectId } = parsed.data;
    if (action === "TEST_REGISTER" || action === "TEST_RENEW") {
      if (
        context.role !== "owner" ||
        request.headers.get("origin") !== new URL(request.url).origin ||
        request.headers.get("content-type") !== "application/json"
      ) {
        return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 });
      }
      const { sandboxOrder } = await import("@/lib/domains/sandbox");
      return await sandboxOrder(context.organizationId, action, domain);
    }
    if (action === "LINK" || action === "CHALLENGE") {
      if (!["owner", "admin"].includes(context.role)) {
        return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 });
      }
      if (
        !projectId ||
        !request.headers.get("content-type")?.startsWith("application/json") ||
        request.headers.get("sec-fetch-site") === "cross-site"
      ) {
        return NextResponse.json({ code: "INVALID_REQUEST" }, { status: 400 });
      }
      const { manageDomain } = await import("@/lib/domains/manage");
      return await manageDomain(
        context.organizationId,
        context.user.id,
        action,
        domain,
        projectId
      );
    }
    if (action === "PURCHASE" || action === "RENEW") {
      // A provider key alone cannot enable payment: fulfillment does not exist yet.
      // Never collect money for a domain we cannot register and reconcile.
      return NextResponse.json(
        {
          error:
            "شراء النطاقات وتجديدها غير مفعّل حتى اكتمال التسجيل والدفع والتحقق من الملكية. لم يُخصم أي مبلغ.",
          code: "DOMAIN_FULFILLMENT_NOT_READY",
        },
        { status: 503 }
      );
    }
    try {
      const result = await checkRegistrarDomain(domain);
      return NextResponse.json(
        { ...result, purchasable: false, purchased: false },
        { headers: { "Cache-Control": "no-store" } }
      );
    } catch {
      return NextResponse.json(
        {
          error: "تعذّر التحقق من المسجّل. لا تتوفر نتيجة مؤكدة أو سعر للشراء.",
          code: "REGISTRAR_UNAVAILABLE",
        },
        { status: 502 }
      );
    }
  } catch {
    return NextResponse.json({ error: "تعذّر تنفيذ الطلب" }, { status: 500 });
  }
}
