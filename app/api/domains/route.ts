import { NextResponse } from "next/server";
import { z } from "zod";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { checkRegistrarDomain, normalizeDomain } from "@/lib/domains/registrar";
import { domainWriteAccess } from "@/lib/domains/release";

function ordersUnavailable() {
  return NextResponse.json(
    {
      code: "DOMAIN_FULFILLMENT_NOT_READY",
      error:
        "التسعير متاح. التسجيل والتجديد غير متاحين حاليًا. لم يُخصم أي مبلغ.",
    },
    { status: 503 }
  );
}

function writesUnavailable() {
  return NextResponse.json(
    { code: "PROVIDER_WRITES_DISABLED" },
    { status: 503 }
  );
}

const domainSchema = z
  .object({
    action: z.enum([
      "CHECK",
      "PURCHASE",
      "RENEW",
      "TEST_REGISTER",
      "TEST_RENEW",
      "DNS",
      "INITIALIZE_DNS",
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
    if (body?.action === "PRICE" || body?.action === "CONFIRM_ORDER") {
      if (
        context.role !== "owner" ||
        request.headers.get("origin") !== new URL(request.url).origin ||
        request.headers.get("content-type") !== "application/json"
      ) {
        return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 });
      }
      if (
        body.action === "CONFIRM_ORDER" &&
        process.env.VERCEL_ENV !== "production"
      ) {
        return NextResponse.json({ code: "PRODUCTION_ONLY" }, { status: 403 });
      }
      if (body.action === "CONFIRM_ORDER" && !domainWriteAccess().orders) {
        return ordersUnavailable();
      }
      const { order, orderInput } = await import("@/lib/domains/commerce");
      const parsedOrder = orderInput.safeParse(body);
      if (!parsedOrder.success) {
        return NextResponse.json({ code: "INVALID_ORDER" }, { status: 400 });
      }
      return await order(
        context.organizationId,
        context.user.id,
        parsedOrder.data
      );
    }
    if (body?.action === "SITE") {
      if (
        context.role !== "owner" ||
        request.headers.get("origin") !== new URL(request.url).origin ||
        request.headers.get("content-type") !== "application/json"
      ) {
        return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 });
      }
      const { hostSite, siteCommand } = await import("@/lib/domains/hosting");
      const parsedSite = z
        .object({
          action: z.literal("SITE"),
          id: z.string().uuid(),
          command: siteCommand,
        })
        .strict()
        .safeParse(body);
      if (!parsedSite.success) {
        return NextResponse.json({ code: "INVALID_SITE" }, { status: 400 });
      }
      const command = parsedSite.data.command.action;
      if (
        (command === "DEPLOY" || command === "ROUTE") &&
        !domainWriteAccess().hosting
      ) {
        return writesUnavailable();
      }
      return await hostSite(
        context.organizationId,
        context.user.id,
        parsedSite.data.id,
        parsedSite.data.command
      );
    }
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
    if (
      action === "LINK" ||
      action === "CHALLENGE" ||
      action === "DNS" ||
      action === "INITIALIZE_DNS"
    ) {
      if (
        (action === "DNS" || action === "INITIALIZE_DNS") &&
        (context.role !== "owner" ||
          request.headers.get("origin") !== new URL(request.url).origin)
      ) {
        return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 });
      }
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
      if (
        (action === "DNS" || action === "INITIALIZE_DNS") &&
        !domainWriteAccess().dns
      ) {
        return writesUnavailable();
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
      // Legacy requests carry no account quote or debit consent.
      // Never collect money for a domain we cannot register and reconcile.
      return ordersUnavailable();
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
