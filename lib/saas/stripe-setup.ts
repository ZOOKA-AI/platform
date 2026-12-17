import "server-only";

import { eq } from "drizzle-orm";
import type Stripe from "stripe";

import { adminDb } from "@/lib/db/queries";
import { platformFlag } from "@/lib/db/schema";
import { getStripe } from "@/lib/saas/stripe";
import {
  decryptWorkspaceSecret,
  encryptWorkspaceSecret,
} from "@/lib/workspace/secrets/crypto";

/**
 * Stripe billing setup run from inside the platform.
 *
 * The owner has no dashboard access to the Stripe account behind the production key, so the
 * setup runs server-side with the key that is already stored in production:
 *  - who the account is (read-only), so the owner can see where payments land;
 *  - one monthly price per paid plan, found again by lookup_key so a second run creates nothing;
 *  - one webhook endpoint for this platform's URL. Stripe shows its signing secret only once, at
 *    creation, so it is sealed with AES-256-GCM (WORKSPACE_SECRETS_ENCRYPTION_KEY) into
 *    PlatformFlag (RLS on, no anon/authenticated/engineer_ro grant) and never returned or logged.
 * Nothing here charges anyone.
 */

export const WEBHOOK_EVENTS: Stripe.WebhookEndpointCreateParams.EnabledEvent[] =
  [
    "checkout.session.completed",
    "customer.subscription.updated",
    "customer.subscription.deleted",
    "invoice.paid",
    "invoice.payment_failed",
  ];

export const PLAN_PRICES = [
  {
    plan: "pro",
    name: "ZOOKA AI Pro",
    lookupKey: "zooka_pro_monthly_usd",
    unitAmount: 1900,
  },
  {
    plan: "business",
    name: "ZOOKA AI Business",
    lookupKey: "zooka_business_monthly_usd",
    unitAmount: 4900,
  },
] as const;

const WEBHOOK_FLAG = "stripe_webhook";
const SEAL_SCOPE = "platform";
const SEAL_NAME = "stripe_webhook_secret";

type StripeLike = Pick<
  Stripe,
  "accounts" | "prices" | "products" | "webhookEndpoints"
>;

export interface StripeAccountSummary {
  id: string;
  name: string | null;
  country: string | null;
  email: string | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  mode: "live" | "test";
}

function keyMode(): "live" | "test" {
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  return key.startsWith("sk_live") || key.startsWith("rk_live")
    ? "live"
    : "test";
}

export async function describeStripeAccount(
  stripe: StripeLike = getStripe()
): Promise<StripeAccountSummary> {
  const account = await stripe.accounts.retrieveCurrent();
  return {
    id: account.id,
    name:
      account.business_profile?.name ??
      account.settings?.dashboard?.display_name ??
      null,
    country: account.country ?? null,
    email: account.email ?? null,
    chargesEnabled: Boolean(account.charges_enabled),
    payoutsEnabled: Boolean(account.payouts_enabled),
    mode: keyMode(),
  };
}

/** One recurring monthly USD price per paid plan; an existing active price with the lookup_key is reused. */
export async function ensurePlanPrices(
  stripe: StripeLike = getStripe()
): Promise<Array<{ plan: string; priceId: string; created: boolean }>> {
  const out: Array<{ plan: string; priceId: string; created: boolean }> = [];
  for (const spec of PLAN_PRICES) {
    const existing = await stripe.prices.list({
      lookup_keys: [spec.lookupKey],
      active: true,
      limit: 1,
    });
    const found = existing.data[0];
    if (
      found &&
      found.unit_amount === spec.unitAmount &&
      found.currency === "usd" &&
      found.recurring?.interval === "month"
    ) {
      out.push({ plan: spec.plan, priceId: found.id, created: false });
      continue;
    }
    const product = await stripe.products.create({
      name: spec.name,
      metadata: { zooka_plan: spec.plan },
    });
    const price = await stripe.prices.create({
      product: product.id,
      currency: "usd",
      unit_amount: spec.unitAmount,
      recurring: { interval: "month" },
      lookup_key: spec.lookupKey,
      // A price whose amount changed takes the lookup_key over from the old one.
      transfer_lookup_key: true,
      metadata: { zooka_plan: spec.plan },
    });
    out.push({ plan: spec.plan, priceId: price.id, created: true });
  }
  return out;
}

interface StoredWebhook {
  endpointId: string;
  url: string;
  sealed: string;
  createdAt: string;
}

async function readStoredWebhook(): Promise<StoredWebhook | null> {
  const [row] = await adminDb()
    .select({ value: platformFlag.value })
    .from(platformFlag)
    .where(eq(platformFlag.key, WEBHOOK_FLAG))
    .limit(1);
  const value = row?.value as Partial<StoredWebhook> | undefined;
  if (!value?.endpointId || !value.sealed || !value.url) {
    return null;
  }
  return value as StoredWebhook;
}

/** The webhook signing secret: the environment variable wins, then the sealed one from the setup. */
export async function resolveWebhookSecret(): Promise<string | null> {
  if (process.env.STRIPE_WEBHOOK_SECRET) {
    return process.env.STRIPE_WEBHOOK_SECRET;
  }
  try {
    const stored = await readStoredWebhook();
    return stored
      ? decryptWorkspaceSecret(stored.sealed, SEAL_SCOPE, SEAL_NAME)
      : null;
  } catch {
    return null;
  }
}

export async function ensureWebhook(
  url: string,
  actorUserId: string,
  stripe: StripeLike = getStripe()
): Promise<{
  endpointId: string;
  created: boolean;
  source: "env" | "sealed" | "new";
}> {
  if (process.env.STRIPE_WEBHOOK_SECRET) {
    const endpoints = await stripe.webhookEndpoints.list({ limit: 100 });
    const match = endpoints.data.find(
      (endpoint) => endpoint.url === url && endpoint.status === "enabled"
    );
    if (match) {
      return { endpointId: match.id, created: false, source: "env" };
    }
  }

  const stored = await readStoredWebhook();
  if (stored && stored.url === url) {
    try {
      const endpoint = await stripe.webhookEndpoints.retrieve(
        stored.endpointId
      );
      if (endpoint.status === "enabled") {
        return { endpointId: endpoint.id, created: false, source: "sealed" };
      }
    } catch {
      // The stored endpoint is gone on Stripe's side; a new one is created below.
    }
  }

  const endpoint = await stripe.webhookEndpoints.create({
    url,
    enabled_events: WEBHOOK_EVENTS,
    description: "ZOOKA AI production billing (created from /admin/billing)",
  });
  if (!endpoint.secret) {
    throw new Error("Stripe returned no signing secret for the new endpoint");
  }

  const value: StoredWebhook = {
    endpointId: endpoint.id,
    url,
    sealed: encryptWorkspaceSecret(endpoint.secret, SEAL_SCOPE, SEAL_NAME),
    createdAt: new Date().toISOString(),
  };
  await adminDb()
    .insert(platformFlag)
    .values({
      key: WEBHOOK_FLAG,
      value,
      note: "Stripe webhook (secret sealed)",
      updatedBy: actorUserId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: platformFlag.key,
      set: {
        value,
        note: "Stripe webhook (secret sealed)",
        updatedBy: actorUserId,
        updatedAt: new Date(),
      },
    });
  return { endpointId: endpoint.id, created: true, source: "new" };
}

const PORTAL_FLAG = "stripe_portal";

/** The configuration the subscription-management portal opens with; null = Stripe's default. */
export async function resolvePortalConfiguration(): Promise<string | null> {
  try {
    const [row] = await adminDb()
      .select({ value: platformFlag.value })
      .from(platformFlag)
      .where(eq(platformFlag.key, PORTAL_FLAG))
      .limit(1);
    const id = (row?.value as { configurationId?: string } | undefined)
      ?.configurationId;
    return id ?? null;
  } catch {
    return null;
  }
}

/**
 * A portal where a subscriber can cancel, change the card and see invoices. An existing default
 * configuration is kept; otherwise one is created and its id is recorded for the portal route.
 */
export async function ensurePortalConfiguration(
  origin: string,
  actorUserId: string,
  stripe: Pick<Stripe, "billingPortal"> = getStripe()
): Promise<{ configurationId: string; created: boolean }> {
  const stored = await resolvePortalConfiguration();
  if (stored) {
    try {
      const existing =
        await stripe.billingPortal.configurations.retrieve(stored);
      if (existing.active) {
        return { configurationId: existing.id, created: false };
      }
    } catch {
      // Gone on Stripe's side; create below.
    }
  }
  const defaults = await stripe.billingPortal.configurations.list({
    is_default: true,
    active: true,
    limit: 1,
  });
  if (defaults.data[0]) {
    return { configurationId: defaults.data[0].id, created: false };
  }

  const configuration = await stripe.billingPortal.configurations.create({
    business_profile: {
      privacy_policy_url: new URL("/privacy", origin).toString(),
      terms_of_service_url: new URL("/terms", origin).toString(),
    },
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
    },
  });
  const value = { configurationId: configuration.id };
  await adminDb()
    .insert(platformFlag)
    .values({
      key: PORTAL_FLAG,
      value,
      note: "Stripe billing portal configuration",
      updatedBy: actorUserId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: platformFlag.key,
      set: {
        value,
        note: "Stripe billing portal configuration",
        updatedBy: actorUserId,
        updatedAt: new Date(),
      },
    });
  return { configurationId: configuration.id, created: true };
}
