import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  type GatewayDeps,
  processDelivery,
} from "@/lib/webhooks/whatsapp-gateway";

const OLD = "0123456789abcdef0123456789abcdef";
const NEW = "fedcba9876543210fedcba9876543210";
const OTHER = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function sign(secret: string, body: string) {
  return `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

const BODY = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [
    {
      changes: [
        {
          value: {
            metadata: { phone_number_id: "PNID" },
            contacts: [{ wa_id: "971500000000", profile: { name: "t" } }],
            messages: [
              {
                id: "wamid.ROTATION1",
                from: "971500000000",
                type: "text",
                text: { body: "hi" },
              },
            ],
          },
        },
      ],
    },
  ],
});

function deps(appSecret: string | undefined) {
  const rejected: string[] = [];
  const value = {
    rejected,
    deps: {
      appSecret,
      expectedPhoneNumberId: "PNID",
      isRateLimited: () => false,
      claim: async () => true,
      release: async () => undefined,
      forward: async () => true,
      onRejected: (info: { reason: string }) => rejected.push(info.reason),
    } as unknown as GatewayDeps,
  };
  return value;
}

describe("WhatsApp app-secret rotation", () => {
  it("accepts a signature made with the current secret", async () => {
    const { deps: d } = deps(NEW);
    const out = await processDelivery(
      { rawBody: BODY, signature: sign(NEW, BODY), clientKey: "k" },
      d
    );
    expect(out.action).toBe("forward");
  });

  it("accepts a signature made with the previous secret while both are configured", async () => {
    const { deps: d } = deps(`${NEW},${OLD}`);
    const out = await processDelivery(
      { rawBody: BODY, signature: sign(OLD, BODY), clientKey: "k" },
      d
    );
    expect(out.action).toBe("forward");
  });

  it("tolerates spaces around list entries", async () => {
    const { deps: d } = deps(` ${NEW} , ${OLD} `);
    const out = await processDelivery(
      { rawBody: BODY, signature: sign(OLD, BODY), clientKey: "k" },
      d
    );
    expect(out.action).toBe("forward");
  });

  it("still refuses a secret that was never configured", async () => {
    const { deps: d, rejected } = deps(`${NEW},${OLD}`);
    const out = await processDelivery(
      { rawBody: BODY, signature: sign(OTHER, BODY), clientKey: "k" },
      d
    );
    expect(out.action).toBe("reject");
    expect(rejected).toContain("signature_invalid");
  });

  it("treats an empty or whitespace-only setting as missing, never as allow", async () => {
    for (const value of ["", "   ", " , "]) {
      const { deps: d, rejected } = deps(value);
      const out = await processDelivery(
        { rawBody: BODY, signature: sign(OLD, BODY), clientKey: "k" },
        d
      );
      expect(out.action).toBe("reject");
      expect(rejected).toContain("secret_missing");
    }
  });

  it("refuses when the signature is missing even with two secrets configured", async () => {
    const { deps: d } = deps(`${NEW},${OLD}`);
    const out = await processDelivery(
      { rawBody: BODY, signature: null, clientKey: "k" },
      d
    );
    expect(out.action).toBe("reject");
  });
});
