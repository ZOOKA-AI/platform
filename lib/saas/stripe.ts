import "server-only";

import Stripe from "stripe";

import { liveStripeAllowed, stripeKeyMode } from "@/lib/saas/stripe-mode";

let stripeClient: Stripe | undefined;

export function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error("STRIPE_SECRET_KEY is not configured");
  }
  // Live keys are for Production only; a preview or development run cannot take a real payment.
  if (stripeKeyMode(process.env.STRIPE_SECRET_KEY) === "live" && !liveStripeAllowed()) {
    throw new Error("stripe_live_key_outside_production");
  }

  stripeClient ??= new Stripe(process.env.STRIPE_SECRET_KEY, {
    timeout: 45_000,
    maxNetworkRetries: 2,
  });
  return stripeClient;
}

export function getStripeId(
  resource: string | { id: string } | null
): string | null {
  if (!resource) {
    return null;
  }
  return typeof resource === "string" ? resource : resource.id;
}

export function mapStripeStatus(
  status: Stripe.Subscription.Status
): "trialing" | "active" | "past_due" | "canceled" {
  if (status === "trialing") {
    return "trialing";
  }
  if (status === "active") {
    return "active";
  }
  if (status === "canceled") {
    return "canceled";
  }
  return "past_due";
}
