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

/** Identify a secret or restricted key. Do not trim malformed credentials. */
export function stripeKeyMode(secret: string | undefined): StripeMode | null {
  const mode = /^(?:sk|rk)_(live|test)_[A-Za-z0-9][A-Za-z0-9_]*$/.exec(
    secret ?? ""
  )?.[1];
  return mode === "live" || mode === "test" ? mode : null;
}

/** The deployment and its Stripe credentials must agree before billing can write. */
export function configuredStripeMode(
  secret = process.env.STRIPE_SECRET_KEY,
  environment = process.env.VERCEL_ENV
): StripeMode | null {
  const expected = environment === "production" ? "live" : "test";
  return stripeKeyMode(secret) === expected ? expected : null;
}
