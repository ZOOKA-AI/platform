import { captureException } from "@sentry/nextjs";
import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { recordReferralEvent } from "@/lib/affiliate";
import { syncWorkspaceSubscription } from "@/lib/db/queries";
import { grantPaidInvoiceTokens } from "@/lib/saas/invoice-tokens";
import {
  getPlanFromStripePriceId,
  type WorkspacePlan,
  workspacePlans,
} from "@/lib/saas/plans";
import { getStripe, getStripeId, mapStripeStatus } from "@/lib/saas/stripe";
import { configuredStripeMode } from "@/lib/saas/stripe-mode";
import { resolveWebhookSecret } from "@/lib/saas/stripe-setup";
import { claimWebhookEvent, releaseWebhookEvent } from "@/lib/webhooks/events";

function isPaidPlan(plan: WorkspacePlan): plan is "pro" | "business" {
  return plan === "pro" || plan === "business";
}

async function syncFromCheckout(session: Stripe.Checkout.Session) {
  const organizationId = session.metadata?.organizationId;
  const plan = session.metadata?.plan;
  const externalSubscriptionId = getStripeId(session.subscription);

  if (
    session.mode !== "subscription" ||
    !organizationId ||
    (plan !== "pro" && plan !== "business") ||
    !externalSubscriptionId
  ) {
    throw new Error("Checkout session is missing subscription metadata");
  }

  const subscription = await getStripe().subscriptions.retrieve(
    externalSubscriptionId
  );
  if (
    subscription.metadata.organizationId !== organizationId ||
    subscription.metadata.plan !== plan
  ) {
    throw new Error("Stripe subscription metadata does not match Checkout");
  }
  await syncFromSubscription(subscription);
}

async function syncFromSubscription(
  subscription: Stripe.Subscription,
  statusOverride?: "past_due"
) {
  const organizationId = subscription.metadata.organizationId;
  if (!organizationId) {
    throw new Error("Stripe subscription is missing organization metadata");
  }

  const configuredPlan = subscription.metadata.plan;
  const pricePlan = getPlanFromStripePriceId(
    subscription.items.data[0]?.price.id ?? ""
  );
  const plan =
    pricePlan ??
    (configuredPlan === "pro" || configuredPlan === "business"
      ? configuredPlan
      : null);
  if (!plan || !isPaidPlan(plan)) {
    throw new Error("Stripe subscription uses an unconfigured price");
  }

  const status = statusOverride ?? mapStripeStatus(subscription.status);
  await syncWorkspaceSubscription({
    organizationId,
    plan: status === "canceled" ? "free" : plan,
    status,
    externalCustomerId: getStripeId(subscription.customer),
    externalSubscriptionId: subscription.id,
    periodEnd: subscription.items.data[0]?.current_period_end
      ? new Date(subscription.items.data[0].current_period_end * 1000)
      : null,
  });
}

async function syncFromFailedInvoice(invoice: Stripe.Invoice) {
  const subscriptionId = getStripeId(
    invoice.parent?.subscription_details?.subscription ?? null
  );
  if (!subscriptionId) {
    return;
  }
  const subscription = await getStripe().subscriptions.retrieve(subscriptionId);
  await syncFromSubscription(subscription, "past_due");
}

export async function POST(request: Request) {
  const signature = request.headers.get("stripe-signature");
  const mode = configuredStripeMode();
  const webhookSecret = await resolveWebhookSecret();
  if (!mode || !webhookSecret) {
    return NextResponse.json(
      { error: "Webhook is not configured" },
      {
        status: 503,
      }
    );
  }
  if (!signature) {
    return NextResponse.json(
      { error: "Missing stripe-signature header" },
      {
        status: 400,
      }
    );
  }

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(
      await request.text(),
      signature,
      webhookSecret
    );
  } catch {
    return NextResponse.json(
      { error: "Invalid webhook signature" },
      {
        status: 400,
      }
    );
  }

  if (event.livemode !== (mode === "live")) {
    return NextResponse.json(
      { error: "Stripe event mode mismatch" },
      { status: 400 }
    );
  }

  const isFirstDelivery = await claimWebhookEvent({
    provider: "stripe",
    externalId: event.id,
    payload: { type: event.type },
  });
  if (!isFirstDelivery) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  try {
    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      await syncFromCheckout(session);

      const affiliateCode = session.metadata?.affiliateCode;
      const paidPlan = session.metadata?.plan;
      if (affiliateCode && (paidPlan === "pro" || paidPlan === "business")) {
        await recordReferralEvent({
          code: affiliateCode,
          event: "subscribe",
          organizationId: session.metadata?.organizationId ?? null,
          plan: paidPlan,
          amountCents: workspacePlans[paidPlan].price * 100,
          externalRef: `stripe:${session.id}`,
        });
      }
    } else if (
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted"
    ) {
      await syncFromSubscription(event.data.object);
    } else if (event.type === "invoice.payment_failed") {
      await syncFromFailedInvoice(event.data.object);
    } else if (event.type === "invoice.paid") {
      const subscriptionId = getStripeId(
        event.data.object.parent?.subscription_details?.subscription ?? null
      );
      if (subscriptionId) {
        const subscription =
          await getStripe().subscriptions.retrieve(subscriptionId);
        await syncFromSubscription(subscription);
        // Grant failures must reach the outer retry path (which releases the
        // event claim); acknowledging 200 would permanently suppress retries.
        await grantPaidInvoiceTokens(event.data.object, subscription);
      }
    }
  } catch {
    captureException(new Error("Stripe subscription synchronization failed"), {
      tags: { area: "stripe-webhook" },
    });
    await releaseWebhookEvent({ provider: "stripe", externalId: event.id });
    return NextResponse.json(
      { error: "Subscription synchronization failed" },
      { status: 500 }
    );
  }

  return NextResponse.json({ received: true });
}
