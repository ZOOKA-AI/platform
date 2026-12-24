import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { runBillingAudit } from "@/lib/admin/billing-audit";
import {
  auditAction,
  decideApprovalFromAdmin,
  getControlSurface,
  setEmergencyStop,
} from "@/lib/admin/control";
import { ApprovalDecisionError } from "@/lib/agents/command-center";
import { requirePlatformRole } from "@/lib/auth/platform-role";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { adminDb } from "@/lib/db/queries";
import { agentApproval } from "@/lib/db/schema";
import {
  describeStripeAccount,
  ensurePlanPrices,
  ensurePortalConfiguration,
  ensureWebhook,
} from "@/lib/saas/stripe-setup";

/**
 * The command center's write surface.
 *
 * Same guard as the read route: a platform grant by user id, re-checked here so this endpoint cannot
 * be reached by owning a workspace. Every branch writes a PlatformAuditLog row before it answers,
 * including refusals, so the panel's "recent events" is the real history of what was pressed.
 */
async function requireAdmin() {
  const admin = await requirePlatformRole("admin", "api.admin.control");
  const context = admin ? await requireWorkspaceRole("member") : null;
  if (!(admin && context && context.user.id === admin.userId)) {
    return null;
  }
  return { userId: admin.userId, organizationId: context.organizationId };
}

export async function GET() {
  const caller = await requireAdmin();
  if (!caller) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  try {
    return NextResponse.json(await getControlSurface(caller), { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("refresh") }),
  z.object({ action: z.literal("stripe_account") }),
  z.object({ action: z.literal("billing_audit") }),
  z.object({ action: z.literal("stripe_setup"), confirm: z.literal("SETUP") }),
  z.object({ action: z.literal("resync") }),
  z.object({
    action: z.literal("emergency_stop"),
    engaged: z.boolean(),
    reason: z.string().min(8).max(500),
  }),
  z.object({
    action: z.literal("approval"),
    approvalId: z.string().uuid(),
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().max(2000).optional(),
  }),
]);

async function stripeAction(
  action: "stripe_account" | "stripe_setup",
  actorUserId: string
) {
  if (action === "stripe_account") {
    const account = await describeStripeAccount();
    await auditAction({
      actorUserId,
      action: "billing.stripe_account",
      target: account.id,
      outcome: "success",
      metadata: { mode: account.mode, chargesEnabled: account.chargesEnabled },
    });
    return NextResponse.json({ ok: true, account });
  }

  if (action === "stripe_setup") {
    // Creating prices and a webhook in the payment account is reserved to super_admin.
    const superAdmin = await requirePlatformRole(
      "super_admin",
      "api.admin.control.stripe_setup"
    );
    if (!superAdmin || superAdmin.userId !== actorUserId) {
      await auditAction({
        actorUserId,
        action: "billing.stripe_setup",
        outcome: "refused",
      });
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const origin =
      process.env.NEXT_PUBLIC_APP_URL ?? process.env.AUTH_URL ?? null;
    if (!origin || !origin.startsWith("https://")) {
      return NextResponse.json(
        { error: "app_url_not_configured" },
        { status: 503 }
      );
    }
    const account = await describeStripeAccount();
    const prices = await ensurePlanPrices();
    const webhook = await ensureWebhook(
      new URL("/api/stripe/webhook", origin).toString(),
      actorUserId
    );
    const portal = await ensurePortalConfiguration(origin, actorUserId);
    await auditAction({
      actorUserId,
      action: "billing.stripe_setup",
      target: account.id,
      outcome: "success",
      metadata: { mode: account.mode, prices, webhook, portal },
    });
    return NextResponse.json({ ok: true, account, prices, webhook, portal });
  }
  return NextResponse.json({ error: "unknown_action" }, { status: 400 });
}

export async function POST(request: Request) {
  const caller = await requireAdmin();
  if (!caller) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const body = parsed.data;

  try {
    if (body.action === "refresh" || body.action === "resync") {
      // "Refresh" re-reads everything the panel shows; "resync" re-reads only the external sources.
      // Both are real reads of live sources, so both return the surface that was just measured.
      const surface = await getControlSurface(caller);
      await auditAction({
        actorUserId: caller.userId,
        action: body.action === "refresh" ? "admin.refresh" : "admin.resync",
        target: "control_surface",
        outcome: "success",
        metadata: {
          environment: surface.environment,
          approvals: surface.approvals.length,
          events: surface.events.length,
        },
      });
      return NextResponse.json({ ok: true, surface }, { headers: { "cache-control": "no-store" } });
    }

    if (body.action === "billing_audit") {
      // Read-only: counts, findings and Stripe lookups. Nothing is changed anywhere.
      const audit = await runBillingAudit();
      await auditAction({
        actorUserId: caller.userId,
        action: "billing.audit",
        target: "Subscription",
        outcome: "success",
        metadata: {
          rows: audit.totals.rows,
          findings: audit.findings,
          stripeMode: audit.stripeMode,
        },
      });
      return NextResponse.json({ ok: true, audit });
    }

    if (body.action === "stripe_account" || body.action === "stripe_setup") {
      try {
        return await stripeAction(body.action, caller.userId);
      } catch (error) {
        // Stripe's own error text names the problem (permission, mode, URL) and carries no secret.
        const message =
          error instanceof Error ? error.message.slice(0, 300) : "unknown";
        await auditAction({
          actorUserId: caller.userId,
          action: `billing.${body.action}`,
          outcome: "error",
          metadata: { message },
        });
        return NextResponse.json({ error: message }, { status: 502 });
      }
    }

    if (body.action === "emergency_stop") {
      const state = await setEmergencyStop({
        engaged: body.engaged,
        reason: body.reason,
        actorUserId: caller.userId,
      });
      return NextResponse.json({ ok: true, emergency: state });
    }

    const [approval] = await adminDb()
      .select({
        organizationId: agentApproval.organizationId,
        status: agentApproval.status,
      })
      .from(agentApproval)
      .where(eq(agentApproval.id, body.approvalId))
      .limit(1);

    if (!approval) {
      await auditAction({
        actorUserId: caller.userId,
        action: "approval.decide",
        target: body.approvalId,
        outcome: "refused",
        metadata: { reason: "approval_not_found" },
      });
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }

    await decideApprovalFromAdmin({
      organizationId: approval.organizationId,
      approvalId: body.approvalId,
      decision: body.decision,
      decidedBy: caller.userId,
      reason: body.reason,
    }, integrationDbPhases(caller));

    if (!decided) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof ApprovalDecisionError) {
      await auditAction({
        actorUserId: caller.userId,
        action: "approval.decide",
        target: body.action === "approval" ? body.approvalId : null,
        outcome: "refused",
        metadata: { organizationId: caller.organizationId, reason: error.message },
      });
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    await auditAction({
      actorUserId: caller.userId,
      action: body.action,
      target: null,
      outcome: "error",
      metadata: {
        message:
          error instanceof Error ? error.message.slice(0, 200) : "unknown",
      },
    });
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
