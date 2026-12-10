import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ORPHANS_BRIDGE_ISSUER, ORPHANS_BASE44_APP_ID } from "./issuer";

// The Zekr same-origin bridge signs only after checking the user's live Base44
// identity. Its proof authorizes this exact body for at most sixty seconds.
const headerSchema = z.strictObject({
  alg: z.literal("HS256"),
  typ: z.literal("JWT"),
});
const claimsSchema = z.strictObject({
  iss: z.literal(ORPHANS_BRIDGE_ISSUER),
  app: z.literal(ORPHANS_BASE44_APP_ID),
  aud: z.literal("zooka-orphans-agent"),
  scope: z.literal("/orphansservice"),
  sub: z.string().regex(/^[\w.:-]{1,128}$/),
  iat: z.number().int(),
  exp: z.number().int(),
  body_sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

function bridgeSecret() {
  if (process.env.VERCEL_ENV === "preview") {
    const key = process.env.ORPHANS_AGENT_PREVIEW_BRIDGE_SECRET;
    return key !== process.env.ORPHANS_AGENT_BRIDGE_SECRET ? key : undefined;
  }
  return process.env.ORPHANS_AGENT_BRIDGE_SECRET;
}

export function verifyOrphansAssertion(
  authorization: string | null,
  body: string,
  secret = bridgeSecret(),
  now = Math.floor(Date.now() / 1000)
) {
  if (
    !secret ||
    Buffer.byteLength(secret) < 32 ||
    !authorization ||
    authorization.length > 3200
  )
    return null;
  const match =
    /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(
      authorization
    );
  if (!match) return null;
  try {
    const [, header, claims, signature] = match;
    const expected = createHmac("sha256", secret)
      .update(`${header}.${claims}`)
      .digest("base64url");
    if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature)))
      return null;
    headerSchema.parse(
      JSON.parse(Buffer.from(header, "base64url").toString("utf8"))
    );
    const identity = claimsSchema.parse(
      JSON.parse(Buffer.from(claims, "base64url").toString("utf8"))
    );
    if (
      identity.iat > now + 3 ||
      identity.exp <= now ||
      identity.exp <= identity.iat ||
      identity.exp - identity.iat > 60 ||
      identity.body_sha256 !== createHash("sha256").update(body).digest("hex")
    )
      return null;
    return identity.sub;
  } catch {
    return null;
  }
}
