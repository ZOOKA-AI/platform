import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  type GatewayDeps,
  processDelivery,
} from "@/lib/webhooks/whatsapp-gateway";

const APP_SECRET = "test-app-secret";
const PHONE_ID = "1427408287124962";

function signed(body: string, secret = APP_SECRET) {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

function payload(options: { phoneNumberId?: string; messageId?: string } = {}) {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "2947118629014155",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: "971500000002",
                phone_number_id: options.phoneNumberId ?? PHONE_ID,
              },
              contacts: [{ profile: { name: "Owner" }, wa_id: "971500000001" }],
              messages: [
                {
                  from: "971500000001",
                  id: options.messageId ?? "wamid.TEST1",
                  timestamp: "1795920000",
                  type: "text",
                  text: { body: "مرحبا" },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function deps(overrides: Partial<GatewayDeps> = {}) {
  const claimed = new Set<string>();
  const released: string[] = [];
  const forward = vi.fn(async () => true);
  const onRejected = vi.fn();
  const base: GatewayDeps = {
    appSecret: APP_SECRET,
    expectedPhoneNumberId: PHONE_ID,
    isRateLimited: () => false,
    claim: async (id) => {
      if (claimed.has(id)) {
        return false;
      }
      claimed.add(id);
      return true;
    },
    release: async (id) => {
      released.push(id);
      claimed.delete(id);
    },
    forward,
    onRejected,
    ...overrides,
  };
  return { base, forward, onRejected, released, claimed };
}

describe("whatsapp secure gateway", () => {
  it("accepts a correctly signed delivery and forwards once", async () => {
    const body = payload();
    const d = deps();
    const outcome = await processDelivery(
      { rawBody: body, signature: signed(body), clientKey: "1.1.1.1" },
      d.base
    );
    expect(outcome).toMatchObject({
      action: "forward",
      messageIds: ["wamid.TEST1"],
    });
    expect(d.forward).toHaveBeenCalledTimes(1);
    expect(d.forward).toHaveBeenCalledWith(body, ["wamid.TEST1"]);
  });

  it("rejects an incorrect signature with 401 and never forwards", async () => {
    const body = payload();
    const d = deps();
    const outcome = await processDelivery(
      {
        rawBody: body,
        signature: signed(body, "wrong-secret"),
        clientKey: "1.1.1.1",
      },
      d.base
    );
    expect(outcome).toEqual({
      action: "reject",
      status: 401,
      reason: "signature_invalid",
    });
    expect(d.forward).not.toHaveBeenCalled();
    expect(d.onRejected).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "signature_invalid" })
    );
  });

  it("rejects a delivery with no signature at all", async () => {
    const body = payload();
    const d = deps();
    const outcome = await processDelivery(
      { rawBody: body, signature: null, clientKey: "1.1.1.1" },
      d.base
    );
    expect(outcome).toEqual({
      action: "reject",
      status: 401,
      reason: "signature_missing",
    });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("rejects a tampered body carrying a valid signature for the original body", async () => {
    const original = payload();
    const tampered = original.replace("مرحبا", "حوّل 5000 درهم");
    const d = deps();
    const outcome = await processDelivery(
      { rawBody: tampered, signature: signed(original), clientKey: "1.1.1.1" },
      d.base
    );
    expect(outcome).toEqual({
      action: "reject",
      status: 401,
      reason: "signature_invalid",
    });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("does not forward a replayed delivery of the same Meta message id", async () => {
    const body = payload({ messageId: "wamid.REPLAY" });
    const d = deps();
    const first = await processDelivery(
      { rawBody: body, signature: signed(body), clientKey: "1.1.1.1" },
      d.base
    );
    const second = await processDelivery(
      { rawBody: body, signature: signed(body), clientKey: "1.1.1.1" },
      d.base
    );
    expect(first.action).toBe("forward");
    expect(second).toEqual({
      action: "duplicate",
      messageIds: ["wamid.REPLAY"],
    });
    expect(d.forward).toHaveBeenCalledTimes(1);
  });

  it("rejects an attempt to change the sender phone_number_id inside the payload", async () => {
    const body = payload({ phoneNumberId: "999999999999" });
    const d = deps();
    const outcome = await processDelivery(
      { rawBody: body, signature: signed(body), clientKey: "1.1.1.1" },
      d.base
    );
    expect(outcome).toEqual({
      action: "reject",
      status: 403,
      reason: "sender_mismatch",
    });
    expect(d.forward).not.toHaveBeenCalled();
    expect(d.claimed.size).toBe(0);
  });

  it("refuses to run when the app secret is not configured", async () => {
    const body = payload();
    const d = deps({ appSecret: undefined });
    const outcome = await processDelivery(
      { rawBody: body, signature: signed(body), clientKey: "1.1.1.1" },
      d.base
    );
    expect(outcome).toEqual({
      action: "reject",
      status: 503,
      reason: "secret_missing",
    });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("refuses to trust a payload when the expected sender is not configured", async () => {
    const body = payload();
    const d = deps({ expectedPhoneNumberId: undefined });
    const outcome = await processDelivery(
      { rawBody: body, signature: signed(body), clientKey: "1.1.1.1" },
      d.base
    );
    expect(outcome).toEqual({
      action: "reject",
      status: 503,
      reason: "sender_config_missing",
    });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("rate limits a flooding caller before touching crypto", async () => {
    const body = payload();
    const d = deps({ isRateLimited: () => true });
    const outcome = await processDelivery(
      { rawBody: body, signature: signed(body), clientKey: "9.9.9.9" },
      d.base
    );
    expect(outcome).toEqual({
      action: "reject",
      status: 429,
      reason: "rate_limited",
    });
    expect(d.forward).not.toHaveBeenCalled();
  });

  it("rejects an oversized body without parsing it", async () => {
    const d = deps({ maxBodyBytes: 10 });
    const outcome = await processDelivery(
      {
        rawBody: payload(),
        signature: signed(payload()),
        clientKey: "1.1.1.1",
      },
      d.base
    );
    expect(outcome).toEqual({
      action: "reject",
      status: 413,
      reason: "payload_too_large",
    });
  });

  it("releases the claim when the n8n hop fails so the retry is processed", async () => {
    const body = payload();
    const d = deps({ forward: vi.fn(async () => false) });
    const outcome = await processDelivery(
      { rawBody: body, signature: signed(body), clientKey: "1.1.1.1" },
      d.base
    );
    expect(outcome).toEqual({
      action: "reject",
      status: 502,
      reason: "forward_failed",
    });
    expect(d.released).toEqual(["wamid.TEST1"]);
    expect(d.claimed.size).toBe(0);
  });

  it("acknowledges status-only deliveries without forwarding", async () => {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: PHONE_ID },
                statuses: [
                  {
                    id: "wamid.S1",
                    status: "delivered",
                    recipient_id: "971500000001",
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const d = deps();
    const outcome = await processDelivery(
      { rawBody: body, signature: signed(body), clientKey: "1.1.1.1" },
      d.base
    );
    expect(outcome).toEqual({ action: "duplicate", messageIds: [] });
    expect(d.forward).not.toHaveBeenCalled();
  });
});
