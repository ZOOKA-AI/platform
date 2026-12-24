import { NextRequest } from "next/server";
import Stripe from "stripe";
import { proxy } from "@/proxy";

vi.mock("next-auth/jwt", () => ({ getToken: vi.fn(async () => null) }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/(chat)/api/credits/webhook/route";
import { grantCredits } from "@/lib/saas/credits";

vi.mock("@/lib/saas/credits", () => ({ grantCredits: vi.fn() }));
const stripe = new Stripe("sk_test_fixture");
const secret = "whsec_fixture";
const org = "9a4df448-d258-4f11-9aad-a94eed1dd796";
const session = {
  id: "cs_test_fixture",
  mode: "payment",
  livemode: false,
  client_reference_id: org,
  payment_status: "paid",
  amount_total: 500,
  currency: "usd",
  metadata: {
    kind: "credit_topup",
    organizationId: org,
    testMode: "true",
    pack: "mini",
    credits: "500",
  },
};
function receipt(
  livemode = false,
  signatureValid = true,
  type = "checkout.session.completed"
) {
  const payload = JSON.stringify({
    type,
    livemode,
    data: { object: session },
  });
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: signatureValid ? secret : "untrusted",
  });
  return new Request("http://localhost/api/credits/webhook", {
    method: "POST",
    body: payload,
    headers: { "stripe-signature": signature },
  });
}

describe("isolated signed top-up receipt", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("STRIPE_SECRET_KEY_TEST", "sk_test_fixture");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET_TEST", secret);
    vi.mocked(grantCredits).mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());
  it("settles the signed matching receipt using its stable key", async () => {
    vi.mocked(grantCredits).mockResolvedValue({
      ok: true,
      duplicate: false,
      balance: 500,
      credits: 500,
    });
    expect((await POST(receipt())).status).toBe(200);
    expect(grantCredits).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: org,
        credits: 500,
        key: "stripe:topup:cs_test_fixture",
      })
    );
  });
  it("refuses invalid signatures and live-mode events, even with a test session body", async () => {
    expect((await POST(receipt(false, false))).status).toBe(400);
    expect((await POST(receipt(true))).status).toBe(400);
    expect(grantCredits).not.toHaveBeenCalled();
  });
  it("admits a delayed, signed Stripe POST through the proxy using the same settlement key", async () => {
    const signed = receipt(
      false,
      true,
      "checkout.session.async_payment_succeeded"
    );
    const incoming = new NextRequest(signed);
    const admission = await proxy(incoming);
    expect(admission.headers.get("x-middleware-next")).toBe("1");
    vi.mocked(grantCredits).mockResolvedValue({
      ok: true,
      credits: 500,
      balance: 500,
      duplicate: true,
    });
    expect(await (await POST(incoming)).json()).toMatchObject({
      duplicate: true,
      granted: false,
    });
    expect(grantCredits).toHaveBeenCalledWith(
      expect.objectContaining({ key: "stripe:topup:cs_test_fixture" })
    );
  });
  it.each([
    ["GET", "/api/credits/webhook"],
    ["POST", "/api/credits/webhook/other"],
    ["POST", "/api/credits/topup"],
  ])("retains browser authentication for %s %s", async (method, path) => {
    expect(
      (
        await proxy(
          new NextRequest(`http://localhost${path}`, {
            method,
            headers: { accept: "application/json" },
          })
        )
      ).status
    ).toBe(401);
  });
  it("does not credit the production ledger from a test event", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect((await POST(receipt())).status).toBe(503);
    expect(grantCredits).not.toHaveBeenCalled();
  });
});
