import "server-only";
import { createECDH, createHash, createPrivateKey, sign } from "node:crypto";
import { createThrottle } from "@/lib/auth/throttle";
import { guardedFetch } from "@/lib/studio/outbound-guard";
import {
  decryptWorkspaceSecret,
  encryptWorkspaceSecret,
} from "@/lib/workspace/secrets/crypto";

interface Actor {
  organizationId: string;
  userId: string;
}

const DAY = 86_400_000;
const sent = createThrottle({ limit: 1, windowMs: DAY });
const rate = createThrottle({ limit: 12, windowMs: 60_000 });

// Explicit service and path pairs only. Never forward the browser's query,
// arbitrary credentials, a custom port, redirect or a lookalike hostname.
const ENDPOINT =
  /^https:\/\/(?:fcm\.googleapis\.com\/(?:fcm\/send|wp)|updates\.push\.services\.mozilla\.com\/wpush\/v[12]|web\.push\.apple\.com)\/[a-zA-Z0-9_:-]{16,1900}$/;
function supported(endpoint: unknown): endpoint is string {
  return typeof endpoint === "string" && ENDPOINT.test(endpoint);
}

// Opt in per environment. Use the existing workspace envelope key for the
// opaque ticket, never the VAPID signing key. Derive the public point to
// prevent a mismatched public/private configuration.
function configuration(actor: Actor) {
  const key = process.env.ZOOKA_PUSH_VAPID_PRIVATE_KEY;
  const subject = process.env.ZOOKA_PUSH_VAPID_SUBJECT;
  const envelopeKey = process.env.WORKSPACE_SECRETS_ENCRYPTION_KEY;
  if (
    !actor.userId ||
    !actor.organizationId ||
    process.env.ZOOKA_PUSH_ENABLED !== "1" ||
    !key ||
    !/^[\w-]{43}$/.test(key) ||
    !subject ||
    !/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subject) ||
    !envelopeKey ||
    !/^[a-zA-Z0-9+/]{43}=$/.test(envelopeKey) ||
    Buffer.from(envelopeKey, "base64").toString("base64") !== envelopeKey
  ) {
    return null;
  }
  try {
    const privateKey = Buffer.from(key, "base64url");
    if (privateKey.toString("base64url") !== key) {
      return null;
    }
    const pair = createECDH("prime256v1");
    pair.setPrivateKey(privateKey);
    const point = pair.getPublicKey();
    const publicKey = point.toString("base64url");
    const scope = createHash("sha256")
      .update(
        JSON.stringify([
          "reply-push-v1",
          publicKey,
          actor.organizationId,
          actor.userId,
        ])
      )
      .digest("base64url");
    return {
      publicKey,
      scope,
      subject,
      signingKey: createPrivateKey({
        format: "jwk",
        key: {
          kty: "EC",
          crv: "P-256",
          d: key,
          x: point.subarray(1, 33).toString("base64url"),
          y: point.subarray(33).toString("base64url"),
        },
      }),
    };
  } catch {
    return null;
  }
}

export function pushSettings(actor: Actor) {
  const config = configuration(actor);
  return config
    ? {
        configured: true as const,
        publicKey: config.publicKey,
        scope: config.scope,
      }
    : { configured: false as const };
}

export function issuePushTicket(
  actor: Actor,
  endpoint: unknown,
  scope: unknown
) {
  const config = configuration(actor);
  if (!config || config.scope !== scope || !supported(endpoint)) {
    return null;
  }
  const expiresAt = Date.now() + DAY;
  const ticket = encryptWorkspaceSecret(
    JSON.stringify({ expiresAt, endpoint }),
    actor.organizationId,
    `reply-push:${scope}`
  );
  return { ticket, expiresAt, scope: config.scope };
}

function jwtPart(value: object) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

// RFC 8292. No message body, title, text, user id, or URL for the chat is
// sent to the push service. The service worker supplies a generic notification.
// A true result means the service accepted the request, not device delivery.
export async function notifyReply(
  input: Actor & { messageId: string; ticket: string | null }
): Promise<boolean> {
  const { ticket, messageId, organizationId } = input;
  if (!ticket || ticket.length > 3000 || !messageId) {
    return false;
  }
  try {
    const config = configuration(input);
    if (!config) {
      return false;
    }
    const { scope, publicKey, subject, signingKey } = config;
    const binding = JSON.parse(
      decryptWorkspaceSecret(ticket, organizationId, `reply-push:${scope}`)
    );
    if (
      !Number.isSafeInteger(binding.expiresAt) ||
      binding.expiresAt <= Date.now() ||
      !supported(binding.endpoint)
    ) {
      return false;
    }
    const { endpoint } = binding;
    // Suppress competing finish callbacks on this instance and coalesce
    // undelivered copies using the provider's Topic, without retrying failures.
    const topic = createHash("sha256")
      .update(scope)
      .update(messageId)
      .digest("base64url")
      .slice(0, 32);
    if (!sent.check(topic).allowed || !rate.check(scope).allowed) {
      return false;
    }
    const claims = {
      aud: new URL(endpoint).origin,
      sub: subject,
      exp: Math.floor(Date.now() / 1000) + 300,
    };
    const body = `${jwtPart({ typ: "JWT", alg: "ES256" })}.${jwtPart(claims)}`;
    const signature = sign("sha256", Buffer.from(body), {
      key: signingKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    const response = await guardedFetch(
      endpoint,
      {
        method: "POST",
        headers: {
          authorization: `vapid t=${body}.${signature}, k=${publicKey}`,
          TTL: "300",
          Topic: topic,
          "Content-Length": "0",
        },
        signal: AbortSignal.timeout(3000),
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
      },
      { env: {}, maxHops: 0 }
    );
    await response.body?.cancel();
    return response.ok;
  } catch {
    // Provider errors can contain the capability URL. Never log them,
    // retry an ambiguous delivery, or undo a successfully saved reply.
    return false;
  }
}
