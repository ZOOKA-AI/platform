import { NextResponse } from "next/server";
import {
  getTopupStripe,
  topupFromSession,
  topupTestConfigured,
} from "@/lib/saas/credit-topup";
import { grantCredits } from "@/lib/saas/credits";

/**
 * Stripe's word is the only thing that grants credits.
 *
 * The signature is checked against the test endpoint's own secret, and the grant carries a ledger
 * key derived from the session id, so Stripe's retries and our own re-deliveries are no-ops.
 */
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET_TEST?.trim();
  if (
    process.env.VERCEL_ENV === "production" ||
    !secret ||
    !topupTestConfigured()
  ) {
    return NextResponse.json(
      { error: "credits webhook not configured" },
      { status: 503 }
    );
  }
  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "missing signature" }, { status: 400 });
  }
  const payload = await request.text();
  let event: { type?: string; livemode?: boolean; data?: { object?: unknown } };
  try {
    event = getTopupStripe().webhooks.constructEvent(
      payload,
      signature,
      secret
    ) as typeof event;
  } catch (error) {
    const message = (
      error instanceof Error ? error.message : String(error)
    ).slice(0, 120);
    return NextResponse.json(
      { error: "invalid signature", message },
      { status: 400 }
    );
  }

  if (event.livemode !== false) {
    return NextResponse.json(
      { error: "Stripe event mode mismatch" },
      { status: 400 }
    );
  }
  if (
    event.type !== "checkout.session.completed" &&
    event.type !== "checkout.session.async_payment_succeeded"
  ) {
    return NextResponse.json({ received: true, ignored: event.type ?? null });
  }
  const grant = topupFromSession(
    (event.data?.object ?? {}) as Parameters<typeof topupFromSession>[0]
  );
  if (!grant) {
    return NextResponse.json({ received: true, granted: false });
  }

  const result = await grantCredits({
    organizationId: grant.organizationId,
    credits: grant.credits,
    key: grant.key,
    reference: grant.reference,
    metadata: {
      pack: grant.packId,
      amount: grant.amountTotal,
      currency: grant.currency,
      mode: "test",
    },
  });
  if (!result.ok) {
    return NextResponse.json(
      { received: true, granted: false, reason: result.reason },
      { status: 409 }
    );
  }
  return NextResponse.json({
    received: true,
    granted: !result.duplicate,
    duplicate: result.duplicate,
    credits: grant.credits,
    balance: result.balance,
  });
}
