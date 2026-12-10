type StripeMode = "live" | "test";

/** The deployment and its Stripe credentials must agree before billing can write. */
export function configuredStripeMode(
  secret = process.env.STRIPE_SECRET_KEY,
  environment = process.env.VERCEL_ENV
): StripeMode | null {
  const expected = environment === "production" ? "live" : "test";
  const match = /^(?:sk|rk)_(live|test)_[A-Za-z0-9_]+$/.exec(secret ?? "");
  return match?.[1] === expected ? expected : null;
}
