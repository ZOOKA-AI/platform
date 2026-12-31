import { createHash, createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { verifyOrphansAssertion } from "@/lib/ai/orphans/auth";
import {
  ORPHANS_BASE44_APP_ID,
  ORPHANS_BRIDGE_ISSUER,
} from "@/lib/ai/orphans/issuer";

const trustedTime = 1_800_000_000;
const signingFixture = "local-only-test-key-for-bridge-assertions";
const unchangedBody =
  '{"action":"history","sessionId":"674e11bd-a46a-4ed5-a20e-238cb29cfe63"}';
const subject = "synthetic.qa-account";

function issue(
  overrides: Record<string, unknown> = {},
  headerOverrides: Record<string, unknown> = {},
  key = signingFixture
) {
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT", ...headerOverrides })
  ).toString("base64url");
  const claims = Buffer.from(
    JSON.stringify({
      iss: ORPHANS_BRIDGE_ISSUER,
      app: ORPHANS_BASE44_APP_ID,
      aud: "zooka-orphans-agent",
      scope: "/orphansservice",
      sub: subject,
      iat: trustedTime - 1,
      exp: trustedTime + 59,
      body_sha256: createHash("sha256").update(unchangedBody).digest("hex"),
      ...overrides,
    })
  ).toString("base64url");
  const signature = createHmac("sha256", key)
    .update(`${header}.${claims}`)
    .digest("base64url");
  return `Bearer ${header}.${claims}.${signature}`;
}

describe("Zekr bridge assertion", () => {
  it("accepts the expected issuer, application and exact body", () => {
    expect(
      verifyOrphansAssertion(
        issue(),
        unchangedBody,
        signingFixture,
        trustedTime
      )
    ).toBe(subject);
  });

  it.each([
    ["untrusted issuer", { iss: "other-bridge" }],
    ["different Base44 app", { app: "different-fixture-app" }],
    ["different API audience", { aud: "zooka-chat" }],
    ["different route", { scope: "/" }],
    ["invalid subject", { sub: "a/b" }],
    ["expired at the current second", { exp: trustedTime }],
    ["not yet valid", { iat: trustedTime + 4 }],
    ["lifetime longer than one minute", { exp: trustedTime + 60 }],
    ["unrecognized identity metadata", { organizationId: "other-workspace" }],
  ])("rejects a validly signed assertion with %s", (_label, changes) => {
    expect(
      verifyOrphansAssertion(
        issue(changes),
        unchangedBody,
        signingFixture,
        trustedTime
      )
    ).toBeNull();
  });

  it.each([{ alg: "RS256" }, { typ: "text/plain" }])(
    "rejects an unexpected token header",
    (header) => {
      expect(
        verifyOrphansAssertion(
          issue({}, header),
          unchangedBody,
          signingFixture,
          trustedTime
        )
      ).toBeNull();
    }
  );

  it("rejects whitespace changes and a different action under the original signature", () => {
    for (const changed of [
      `${unchangedBody}\n`,
      unchangedBody.replace("history", "decision"),
    ]) {
      expect(
        verifyOrphansAssertion(issue(), changed, signingFixture, trustedTime)
      ).toBeNull();
    }
  });

  it("fails closed without a strong configured key or a matching signature", () => {
    const signatureFromOtherKey = issue(
      {},
      {},
      "different-local-test-key-only-for-this-fixture"
    );
    expect(
      verifyOrphansAssertion(
        signatureFromOtherKey,
        unchangedBody,
        signingFixture,
        trustedTime
      )
    ).toBeNull();
    expect(
      verifyOrphansAssertion(issue(), unchangedBody, "", trustedTime)
    ).toBeNull();
    expect(
      verifyOrphansAssertion(
        issue({}, {}, "short"),
        unchangedBody,
        "short",
        trustedTime
      )
    ).toBeNull();
    expect(
      verifyOrphansAssertion(null, unchangedBody, signingFixture, trustedTime)
    ).toBeNull();
  });
});
