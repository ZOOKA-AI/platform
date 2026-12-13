type StripeMode = "live" | "test";

type Env = Record<string, string | undefined>;

/**
 * Live Stripe keys are refused unless the owner switched live billing on for production.
 *
 * Until then Stripe runs in test mode (a Sandbox) only: a live key pasted by mistake, or one an
 * integration adds, cannot take a real payment. Turning it on is the owner's decision:
 * `STRIPE_LIVE_ENABLED=true` in Production, with a live key.
 */
export function liveStripeAllowed(env: Env = process.env): boolean {
  return env.VERCEL_ENV === "production" && env.STRIPE_LIVE_ENABLED === "true";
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
  environment = process.env.VERCEL_ENV,
  liveEnabled = process.env.STRIPE_LIVE_ENABLED
): StripeMode | null {
  const expected = environment === "production" ? "live" : "test";
  if (stripeKeyMode(secret) !== expected) return null;
  if (
    expected === "live" &&
    !liveStripeAllowed({
      VERCEL_ENV: environment,
      STRIPE_LIVE_ENABLED: liveEnabled,
    })
  ) {
    return null;
  }
  return expected;
}
