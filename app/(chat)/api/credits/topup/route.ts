import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";

import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { CREDIT_PACKS } from "@/lib/saas/credit-packs";
import {
  creditsTopupEnabled,
  getTopupStripe,
  planTopup,
  TOPUP_METADATA_KIND,
  topupDescription,
  topupTestConfigured,
} from "@/lib/saas/credit-topup";
import { creditBalance } from "@/lib/saas/credits";

const schema = z.object({
  pack: z.enum(CREDIT_PACKS.map((pack) => pack.id) as [string, ...string[]]),
  displayedOrganizationId: z.string().optional(),
});

function origin(request: Request) {
  // Return the buyer to the host they are signed in on. The per-deployment VERCEL_URL has no
  // session cookie, so a preview prefers its configured branch URL, then the stable branch alias.
  const configured = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "");
  if (configured) {
    return configured;
  }
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_BRANCH_URL) {
    return `https://${process.env.VERCEL_BRANCH_URL}`;
  }
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  const url = new URL(request.url);
  return `${url.protocol}//${url.host}`;
}

async function POSTImpl(request: Request) {
  const context = await requireWorkspaceRole("admin");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json(
      { error: "Workspace admin access required" },
      { status: 403 }
    );
  }

  // Test mode only, behind its own switch: without both, nothing is created at all.
  if (!creditsTopupEnabled()) {
    return NextResponse.json(
      {
        error: "credits_topup_disabled",
        message: "Buying credits is not open yet.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (!topupTestConfigured()) {
    return NextResponse.json(
      {
        error: "credits_topup_unavailable",
        message:
          "Test checkout and its credit settlement webhook must both be configured.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid pack" }, { status: 400 });
  }
  const selectedWorkspace = (await cookies()).get("active-workspace")?.value;
  if (
    parsed.data.displayedOrganizationId !== context.organizationId ||
    (selectedWorkspace !== undefined &&
      selectedWorkspace !== context.organizationId)
  ) {
    return NextResponse.json(
      { error: "workspace_selection_changed" },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }

  const plan = planTopup(parsed.data.pack);
  if (!plan) {
    return NextResponse.json({ error: "Invalid pack" }, { status: 400 });
  }

  // Clients without an idempotency key start a new purchase. Clients retrying a purchase send the same UUID.
  const attempt = z
    .uuid()
    .safeParse(request.headers.get("Idempotency-Key") ?? randomUUID());
  if (!attempt.success) {
    return NextResponse.json(
      { error: "Invalid Idempotency-Key" },
      { status: 400 }
    );
  }
  const balance = await creditBalance(context.organizationId).catch(() => null);
  if (balance === null) {
    return NextResponse.json(
      {
        error: "credits_ledger_unavailable",
        message:
          "Test credit checkout is unavailable while the workspace balance cannot be read.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
  const headers = {
    "Cache-Control": "no-store",
    "Idempotency-Key": attempt.data,
  };
  const base = origin(request);
  try {
    const stripe = getTopupStripe();
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "usd",
              unit_amount: plan.amount,
              product_data: { name: topupDescription(plan) },
            },
          },
        ],
        client_reference_id: context.organizationId,
        metadata: {
          kind: TOPUP_METADATA_KIND,
          organizationId: context.organizationId,
          pack: plan.packId,
          credits: String(plan.credits),
          testMode: "true",
        },
        success_url: `${base}/workspace/billing/credits?topup=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${base}/workspace/billing/credits?topup=cancelled`,
      },
      {
        idempotencyKey: `topup:${context.organizationId}:${context.user.id}:${plan.packId}:${attempt.data}`,
      }
    );
    if (session.livemode !== false || !session.url) {
      return NextResponse.json(
        { error: "credits_topup_unavailable" },
        { status: 502, headers }
      );
    }
    return NextResponse.json(
      {
        url: session.url,
        sessionId: session.id,
        livemode: session.livemode,
        credits: plan.credits,
        amount: plan.amount,
        currency: "usd",
        balance,
      },
      { headers }
    );
  } catch (error) {
    const message = (
      error instanceof Error ? error.message : String(error)
    ).slice(0, 160);
    return NextResponse.json(
      { error: "credits_topup_failed", message },
      { status: 502, headers }
    );
  }
}

export const POST = withRequestTenantHandler(POSTImpl);
