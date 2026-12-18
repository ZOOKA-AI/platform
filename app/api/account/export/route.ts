import { captureException } from "@sentry/nextjs";
import { ipAddress } from "@vercel/functions";
import { NextResponse } from "next/server";
import {
  accountExportFilename,
  buildAccountExport,
} from "@/lib/account/export";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { readAccountExportRows } from "@/lib/db/account-export";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { ChatbotError } from "@/lib/errors";
import { getLang } from "@/lib/i18n";
import { checkIpRateLimit } from "@/lib/ratelimit";
import { loadProfile } from "@/lib/settings/profile-action";

async function GETImpl(request: Request) {
  const isArabic = (await getLang()) === "ar";
  try {
    await checkIpRateLimit(ipAddress(request));
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof ChatbotError
            ? isArabic
              ? "تم تجاوز عدد المحاولات. حاول مرة أخرى لاحقاً."
              : "Too many attempts. Try again later."
            : isArabic
              ? "تعذّر التحقق من الطلب. حاول مرة أخرى."
              : "The request could not be checked. Try again.",
      },
      { status: error instanceof ChatbotError ? 429 : 503 }
    );
  }

  const context = await getWorkspaceContext();
  if (!context || context.user.type === "guest") {
    return NextResponse.json(
      { error: isArabic ? "يجب تسجيل الدخول أولاً." : "Sign in first." },
      { status: 401 }
    );
  }

  try {
    const rows = await readAccountExportRows(context.user.id);
    if (!rows) {
      return NextResponse.json(
        { error: isArabic ? "الحساب غير موجود." : "Account not found." },
        { status: 404 }
      );
    }
    // The optional profile lives behind its own account-scoped policy.
    const profile = await loadProfile(context.user.id);
    const now = new Date();
    const body = JSON.stringify(
      buildAccountExport({ ...rows, profile }, now),
      null,
      2
    );
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${accountExportFilename(now)}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    captureException(new Error("Account export failed"), {
      tags: { area: "account-export" },
    });
    return NextResponse.json(
      {
        error: isArabic
          ? "تعذّر تجهيز نسخة بياناتك الآن. حاول مرة أخرى أو تواصل مع الدعم."
          : "Your data export could not be prepared. Retry or contact support.",
      },
      { status: 500 }
    );
  }
}

// Tenant-scoped wrapper: query work runs inside the caller's tenant transaction.
export const GET = withRequestTenantHandler(GETImpl);
