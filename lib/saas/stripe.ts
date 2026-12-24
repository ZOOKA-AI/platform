import "server-only";

import { createHash } from "node:crypto";
import Stripe from "stripe";
import { liveStripeAllowed, stripeKeyMode } from "@/lib/saas/stripe-mode";

let cached: { fingerprint: string; client: Stripe } | undefined;

export function getStripe() {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    throw new Error("STRIPE_SECRET_KEY is not configured");
  }

  // Check every request, including warm processes after a configuration change.
  const mode = stripeKeyMode(secret);
  if (!mode) {
    throw new Error("stripe_invalid_secret_key");
  }
  if (mode === "live" && !liveStripeAllowed()) {
    throw new Error("stripe_live_key_outside_production");
  }
  if (mode === "test" && liveStripeAllowed()) {
    throw new Error("stripe_test_key_in_production");
  }

  // Rotate the client even if the replacement credential has the same mode.
  const fingerprint = createHash("sha256").update(secret).digest("hex");
  if (cached?.fingerprint !== fingerprint) {
    const client = new Stripe(secret, {
      timeout: 45_000,
      maxNetworkRetries: 2,
    });
    cached = { fingerprint, client };
  }
  return cached.client;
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
