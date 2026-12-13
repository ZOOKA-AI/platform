type StripeMode = "live" | "test";

type Env = Record<string, string | undefined>;

/**
 * Live Stripe keys belong to Production only.
 *
 * Production keeps taking real payments with its live key, unchanged. Previews and development run
 * in test mode (a Stripe Sandbox): a live key there, pasted by mistake or added by an integration,
 * is refused, so a test run can never take a real payment.
 */
export function liveStripeAllowed(env: Env = process.env): boolean {
  return env.VERCEL_ENV === "production";
}

export function stripeKeyMode(secret: string | undefined): StripeMode | null {
  return (
    (/^(?:sk|rk)_(live|test)_[A-Za-z0-9_]+$/.exec(secret ?? "")?.[1] as
      | StripeMode
      | undefined) ?? null
  );
}

/** The deployment and its Stripe credentials must agree before billing can write. */
export function configuredStripeMode(
  secret = process.env.STRIPE_SECRET_KEY,
  environment = process.env.VERCEL_ENV
): StripeMode | null {
  const expected = environment === "production" ? "live" : "test";
  return stripeKeyMode(secret) === expected ? expected : null;
}
