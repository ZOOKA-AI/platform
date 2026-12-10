import { NextResponse } from "next/server";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { getWorkspaceBilling } from "@/lib/db/queries";
import { getStripe } from "@/lib/saas/stripe";
import { resolvePortalConfiguration } from "@/lib/saas/stripe-setup";

async function POSTImpl(request: Request) {
  const context = await requireWorkspaceRole("admin");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json(
      { error: "Workspace admin access required" },
      {
        status: 403,
      }
    );
  }

  if (!process.env.STRIPE_SECRET_KEY) {
    return NextResponse.json(
      { error: "Billing setup required: configure STRIPE_SECRET_KEY." },
      {
        status: 503,
      }
    );
  }

  const billing = await getWorkspaceBilling(context.organizationId);
  const customerId = billing.subscription?.externalCustomerId;
  if (!customerId) {
    // Nothing to manage yet. Say so plainly and point at the plans instead of a
    // generic failure: the person reading this has no billing relationship to open.
    return missingCustomer();
  }

  try {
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
        {
          status: 503,
        }
      );
    }

    const configuration = await resolvePortalConfiguration();
    const session = await getStripe().billingPortal.sessions.create({
      customer: customerId,
      return_url: new URL("/workspace/billing", appOrigin).toString(),
      ...(configuration ? { configuration } : {}),
    });

    return NextResponse.json({ url: session.url });
  } catch (error) {
    // A subscription row can point at a customer that does not exist in the live
    // Stripe account (seeded rows, a test-mode id, a deleted customer). Stripe
    // answers `resource_missing`, and that is a data problem to explain, not a
    // server failure: 409 with the plans, never 502. No row is touched here.
    if (isMissingStripeCustomer(error)) {
      console.warn("Billing portal: Stripe customer not found", {
        organizationId: context.organizationId,
      });
      return missingCustomer();
    }
    console.error("Failed to create Stripe billing portal session", error);
    return NextResponse.json(
      { error: "Unable to open subscription management" },
      {
        status: 502,
      }
    );
  }
}

/** Stripe's own words for "this customer id is not in this account". */
function isMissingStripeCustomer(error: unknown) {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  const code = typeof candidate?.code === "string" ? candidate.code : "";
  const message =
    typeof candidate?.message === "string" ? candidate.message : "";
  return code === "resource_missing" && /customer/i.test(message);
}

/** One answer for every "there is no Stripe customer to open" case. */
function missingCustomer() {
  return NextResponse.json(
    {
      error: "stripe_customer_missing",
      message:
        "This workspace has no Stripe customer to manage yet. Choose a plan to start a subscription.",
      pricingUrl: "/pricing",
    },
    {
      status: 409,
      headers: { "Cache-Control": "no-store" },
    }
  );
}

// Tenant-scoped wrappers: query work runs inside the caller's tenant transaction.
export const POST = withRequestTenantHandler(POSTImpl);
