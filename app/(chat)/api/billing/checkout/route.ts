import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { normalizeCode, REFERRAL_COOKIE } from "@/lib/affiliate";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { getWorkspaceBilling } from "@/lib/db/queries";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import {
  launchDecision,
  publicCheckoutEnabled,
} from "@/lib/saas/commercial-launch";
import { getStripePriceId, paidWorkspacePlans } from "@/lib/saas/plans";
import { getStripe } from "@/lib/saas/stripe";
import { configuredStripeMode } from "@/lib/saas/stripe-mode";
import { resolveWebhookSecret } from "@/lib/saas/stripe-setup";

const checkoutSchema = z.object({
  plan: z.enum(paidWorkspacePlans),
  displayedOrganizationId: z.string().optional(),
});

async function POSTImpl(request: Request) {
  if (!publicCheckoutEnabled()) {
    return NextResponse.json({ error: "paid_signup_closed" }, { status: 503 });
  }
  const context = await requireWorkspaceRole("admin");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json(
      { error: "Workspace admin access required" },
      {
        status: 403,
      }
    );
  }

  // Controlled rollout: the switch is on, so the allowlist decides. A refused identity is told
  // plainly that the launch is limited; nothing about the list is echoed back.
  const launch = launchDecision({
    email: context.user.email,
    organizationId: context.organizationId,
  });
  if (!launch.allowed) {
    return NextResponse.json(
      {
        error: "launch_allowlist_only",
        message:
          "Paid subscriptions are open to a limited group during the launch. Your workspace is not on the list yet.",
        pricingUrl: "/pricing",
      },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const parsed = checkoutSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid plan" }, { status: 400 });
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

  const priceId = getStripePriceId(parsed.data.plan);
  if (!process.env.STRIPE_SECRET_KEY) {
    return NextResponse.json(
      { error: "Billing setup required: configure STRIPE_SECRET_KEY." },
      { status: 503 }
    );
  }
  if (!priceId) {
    return NextResponse.json(
      {
        error: `Billing setup required: configure STRIPE_PRICE_${parsed.data.plan.toUpperCase()} with its Stripe Price ID.`,
      },
      { status: 503 }
    );
  }

  try {
    if (!configuredStripeMode() || !(await resolveWebhookSecret())) {
      return NextResponse.json(
        { error: "billing_setup_required" },
        { status: 503 }
      );
    }

    const billing = await getWorkspaceBilling(context.organizationId);
    const stripe = getStripe();

    // Guard against stale subscription records left by earlier test-mode runs:
    // only block checkout when the subscription really exists in the live account.
    const storedSubId = billing.subscription?.externalSubscriptionId;
    if (
      storedSubId &&
      ["active", "trialing", "past_due"].includes(
        billing.subscription?.status ?? ""
      )
    ) {
      let liveSubActive = false;
      try {
        const sub = await stripe.subscriptions.retrieve(storedSubId);
        liveSubActive = ["active", "trialing", "past_due"].includes(sub.status);
      } catch (error) {
        if (!isMissingStripeResource(error)) {
          throw error;
        }
      }
      if (liveSubActive) {
        return NextResponse.json(
          { error: "This workspace already has a paid subscription" },
          { status: 409 }
        );
      }
    }

    let reusableCustomerId: string | undefined;
    if (billing.subscription?.externalCustomerId) {
      try {
        const customer = await stripe.customers.retrieve(
          billing.subscription.externalCustomerId
        );
        if (!(customer as { deleted?: boolean }).deleted) {
          reusableCustomerId = billing.subscription.externalCustomerId;
        }
      } catch (error) {
        if (!isMissingStripeResource(error)) {
          throw error;
        }
      }
    }
    const configuredOrigin =
      process.env.NEXT_PUBLIC_APP_URL ??
      process.env.AUTH_URL ??
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null);
    const appOrigin =
      configuredOrigin ??
      (process.env.NODE_ENV === "production"
        ? null
        : new URL(request.url).origin);
    if (!appOrigin) {
      return NextResponse.json(
        { error: "Application URL is not configured" },
        { status: 503 }
      );
    }

    let affiliateCode: string | null = null;
    try {
      affiliateCode = normalizeCode(
        (await cookies()).get(REFERRAL_COOKIE)?.value
      );
    } catch {
      affiliateCode = null;
    }
    const affiliateMeta: Record<string, string> = affiliateCode
      ? { affiliateCode }
      : {};

    const checkout = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: context.organizationId,
      ...(reusableCustomerId
        ? { customer: reusableCustomerId }
        : { customer_email: context.user.email ?? undefined }),
      metadata: {
        organizationId: context.organizationId,
        plan: parsed.data.plan,
        ...affiliateMeta,
      },
      subscription_data: {
        metadata: {
          organizationId: context.organizationId,
          plan: parsed.data.plan,
          ...affiliateMeta,
        },
      },
      success_url: new URL(
        "/workspace/billing?success=1",
        appOrigin
      ).toString(),
      cancel_url: new URL("/pricing?canceled=1", appOrigin).toString(),
    });

    return NextResponse.json({ url: checkout.url });
  } catch (error) {
    console.error("Failed to create Stripe Checkout session", {
      type: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json(
      { error: "Unable to start checkout" },
      { status: 502 }
    );
  }
}

function isMissingStripeResource(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "resource_missing" &&
    "statusCode" in error &&
    error.statusCode === 404
  );
}

// Tenant-scoped wrappers: query work runs inside the caller's tenant transaction.
export const POST = withRequestTenantHandler(POSTImpl);
