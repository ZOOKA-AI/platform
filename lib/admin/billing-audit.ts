import "server-only";

import { sql } from "drizzle-orm";

import { adminDb } from "@/lib/db/queries";
import { getStripe } from "@/lib/saas/stripe";

/**
 * A read-only audit of every Subscription row against who owns it and what Stripe says.
 *
 * Nothing is written: no subscription, customer or entitlement is changed, created or deleted.
 * Ids are shown shortened. The Stripe check runs only for rows that carry a Stripe id, against
 * whichever account the production key opens (live or test, reported as such).
 */

export type OwnerKind = "guest" | "internal" | "real" | "none";

export interface AuditRow {
  subscriptionId: string;
  organizationId: string;
  plan: "free" | "pro" | "business";
  status: "trialing" | "active" | "past_due" | "canceled";
  periodEnd: string | null;
  customerId: string | null;
  stripeSubscriptionId: string | null;
  ownerEmail: string | null;
}

export type Finding =
  | "free_without_stripe" // expected: a free workspace never went through checkout
  | "paid_without_stripe" // pro/business granted with no Stripe subscription behind it
  | "paid_expired_still_active" // active/trialing paid plan whose period ended
  | "ok";

const INTERNAL_DOMAIN = "@zooka-ai.com";

export function ownerKind(
  email: string | null,
  internalEmails: string[]
): OwnerKind {
  if (!email) {
    return "none";
  }
  const value = email.toLowerCase();
  if (value.startsWith("guest-")) {
    return "guest";
  }
  if (
    value.endsWith(INTERNAL_DOMAIN) ||
    value.includes("+") ||
    internalEmails.includes(value)
  ) {
    return "internal";
  }
  return "real";
}

export function classify(row: AuditRow, now: number): Finding {
  const paid = row.plan !== "free";
  if (!paid) {
    return row.customerId || row.stripeSubscriptionId
      ? "ok"
      : "free_without_stripe";
  }
  if (!row.stripeSubscriptionId) {
    return "paid_without_stripe";
  }
  const live = row.status === "active" || row.status === "trialing";
  if (live && row.periodEnd && new Date(row.periodEnd).getTime() < now) {
    return "paid_expired_still_active";
  }
  return "ok";
}

export function short(id: string | null): string | null {
  if (!id) {
    return null;
  }
  return id.length <= 12 ? id : `${id.slice(0, 12)}…`;
}

export interface StripeCheck {
  subscriptionId: string;
  customer: "exists" | "deleted" | "missing" | "error" | "none";
  subscription: "missing" | "error" | "none" | string; // a Stripe status when found
  stripePeriodEnd: string | null;
  detail: string | null;
}

export interface BillingAudit {
  generatedAt: string;
  stripeMode: "live" | "test" | "not_connected";
  totals: {
    rows: number;
    byPlanStatus: Record<string, number>;
    byOwner: Record<OwnerKind, number>;
  };
  findings: Record<Finding, number>;
  withoutStripeByOwner: Record<OwnerKind, number>;
  attention: Array<{
    subscription: string | null;
    organization: string | null;
    plan: string;
    status: string;
    periodEnd: string | null;
    owner: OwnerKind;
    finding: Finding;
    stripe: StripeCheck | null;
  }>;
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 120);
}

async function checkStripe(row: AuditRow): Promise<StripeCheck> {
  const stripe = getStripe();
  const out: StripeCheck = {
    subscriptionId: row.subscriptionId,
    customer: "none",
    subscription: "none",
    stripePeriodEnd: null,
    detail: null,
  };
  if (row.customerId) {
    try {
      const customer = await stripe.customers.retrieve(row.customerId);
      out.customer = (customer as { deleted?: boolean }).deleted
        ? "deleted"
        : "exists";
    } catch (error) {
      const code = (error as { code?: string }).code;
      out.customer = code === "resource_missing" ? "missing" : "error";
      out.detail =
        code === "resource_missing"
          ? "customer not in this Stripe account (test-mode id?)"
          : message(error);
    }
  }
  if (row.stripeSubscriptionId) {
    try {
      const subscription = await stripe.subscriptions.retrieve(
        row.stripeSubscriptionId
      );
      out.subscription = subscription.status;
      const end = subscription as unknown as {
        current_period_end?: number;
        items?: { data?: Array<{ current_period_end?: number }> };
      };
      const seconds =
        end.current_period_end ??
        end.items?.data?.[0]?.current_period_end ??
        null;
      out.stripePeriodEnd = seconds
        ? new Date(seconds * 1000).toISOString()
        : null;
    } catch (error) {
      const code = (error as { code?: string }).code;
      out.subscription = code === "resource_missing" ? "missing" : "error";
      out.detail ??=
        code === "resource_missing"
          ? "subscription not in this Stripe account"
          : message(error);
    }
  }
  return out;
}

export async function runBillingAudit(now = Date.now()): Promise<BillingAudit> {
  const internalEmails = (process.env.ADMIN_INTERNAL_EMAILS ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.includes("@"));

  const rows = (await adminDb().execute(sql`
    select s."id"::text as "subscriptionId", s."organizationId"::text as "organizationId",
           s."plan", s."status", s."periodEnd",
           s."externalCustomerId" as "customerId", s."externalSubscriptionId" as "stripeSubscriptionId",
           (select u."email" from "OrganizationMember" m join "User" u on u."id" = m."userId"
             where m."organizationId" = s."organizationId" and m."role" = 'owner'
             order by m."createdAt" limit 1) as "ownerEmail"
    from "Subscription" s`)) as unknown as AuditRow[];

  const byPlanStatus: Record<string, number> = {};
  const byOwner: Record<OwnerKind, number> = {
    guest: 0,
    internal: 0,
    real: 0,
    none: 0,
  };
  const withoutStripeByOwner: Record<OwnerKind, number> = {
    guest: 0,
    internal: 0,
    real: 0,
    none: 0,
  };
  const findings: Record<Finding, number> = {
    free_without_stripe: 0,
    paid_without_stripe: 0,
    paid_expired_still_active: 0,
    ok: 0,
  };
  const attention: BillingAudit["attention"] = [];
  const toCheck: AuditRow[] = [];

  for (const row of rows) {
    const periodEnd = row.periodEnd
      ? new Date(row.periodEnd).toISOString()
      : null;
    const normalized = { ...row, periodEnd };
    const owner = ownerKind(row.ownerEmail, internalEmails);
    const finding = classify(normalized, now);
    byPlanStatus[`${row.plan}·${row.status}`] =
      (byPlanStatus[`${row.plan}·${row.status}`] ?? 0) + 1;
    byOwner[owner] += 1;
    findings[finding] += 1;
    if (!row.customerId && !row.stripeSubscriptionId) {
      withoutStripeByOwner[owner] += 1;
    }
    if (row.customerId || row.stripeSubscriptionId) {
      toCheck.push(normalized);
    }
    if (finding !== "ok" && finding !== "free_without_stripe") {
      attention.push({
        subscription: short(row.subscriptionId),
        organization: short(row.organizationId),
        plan: row.plan,
        status: row.status,
        periodEnd,
        owner,
        finding,
        stripe: null,
      });
    }
  }

  const key = process.env.STRIPE_SECRET_KEY ?? "";
  const stripeMode = key
    ? key.startsWith("sk_live") || key.startsWith("rk_live")
      ? "live"
      : "test"
    : "not_connected";
  if (stripeMode !== "not_connected") {
    const checks = await Promise.all(
      toCheck.slice(0, 50).map((row) => checkStripe(row))
    );
    for (const [index, check] of checks.entries()) {
      const row = toCheck[index];
      const existing = attention.find(
        (item) => item.subscription === short(row.subscriptionId)
      );
      if (existing) {
        existing.stripe = {
          ...check,
          subscriptionId: short(check.subscriptionId) ?? "",
        };
      } else if (
        check.customer !== "exists" ||
        !["active", "trialing", "none"].includes(check.subscription)
      ) {
        attention.push({
          subscription: short(row.subscriptionId),
          organization: short(row.organizationId),
          plan: row.plan,
          status: row.status,
          periodEnd: row.periodEnd,
          owner: ownerKind(row.ownerEmail, internalEmails),
          finding: classify(row, now),
          stripe: {
            ...check,
            subscriptionId: short(check.subscriptionId) ?? "",
          },
        });
      }
    }
  }

  return {
    generatedAt: new Date(now).toISOString(),
    stripeMode,
    totals: { rows: rows.length, byPlanStatus, byOwner },
    findings,
    withoutStripeByOwner,
    attention,
  };
}
