import { verifyHmacSha256 } from "@/lib/webhooks/security";

/**
 * Secure ingress for Meta's WhatsApp webhook.
 *
 * The gateway is the only component allowed to touch an unverified Meta delivery.
 * It fails closed at every step and never forwards anything downstream until the
 * raw body has been proven to carry a valid `X-Hub-Signature-256` for the
 * configured app secret.
 *
 * Design rules encoded here:
 * - The sender identity comes from server configuration, never from the payload.
 * - Every inbound message id is claimed exactly once, so retries cannot create a
 *   second support row, a second WhatsApp reply or a second escalation.
 * - Rejections are reported through `onRejected` so unauthorised attempts can be
 *   counted and alerted on.
 * - The module is pure: crypto, persistence, forwarding, rate limiting and
 *   telemetry are injected, which is what makes the security matrix testable.
 */

export interface NormalizedMessage {
  id: string;
  from: string;
  text: string;
  phoneNumberId: string;
  profileName: string | null;
  timestamp: string | null;
}

export type RejectionReason =
  | "payload_too_large"
  | "rate_limited"
  | "secret_missing"
  | "sender_config_missing"
  | "signature_missing"
  | "signature_invalid"
  | "invalid_json"
  | "wrong_object"
  | "sender_mismatch"
  | "forward_failed";

export type GatewayOutcome =
  | { action: "reject"; status: number; reason: RejectionReason }
  | { action: "duplicate"; messageIds: string[] }
  | {
      action: "forward";
      messageIds: string[];
      messages: NormalizedMessage[];
    };

export interface GatewayDeps {
  /**
   * One secret, or a comma-separated list during a Meta app-secret rotation.
   * Meta accepts both the old and the new secret for a window, and signs
   * deliveries with whichever is current, so a single hard-coded value turns a
   * routine rotation into an inbound outage. Extra entries are not a weakening:
   * every one is still an app secret the owner set on purpose.
   */
  appSecret: string | undefined;
  expectedPhoneNumberId: string | undefined;
  maxBodyBytes?: number;
  verify?: typeof verifyHmacSha256;
  /** May be async: the production limiter counts in Postgres. */
  isRateLimited: (clientKey: string) => boolean | Promise<boolean>;
  claim: (externalId: string) => Promise<boolean>;
  release: (externalId: string) => Promise<void>;
  forward: (rawBody: string, messageIds: string[]) => Promise<boolean>;
  onRejected: (info: {
    reason: RejectionReason;
    clientKey: string;
    detail?: string;
  }) => void;
}

interface MetaMessage {
  id?: string;
  from?: string;
  type?: string;
  timestamp?: string;
  text?: { body?: string };
}

interface MetaPayload {
  object?: string;
  entry?: {
    changes?: {
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: { wa_id?: string; profile?: { name?: string } }[];
        messages?: MetaMessage[];
      };
    }[];
  }[];
}

const DEFAULT_MAX_BODY_BYTES = 512 * 1024;
const REJECT_STATUS: Record<RejectionReason, number> = {
  payload_too_large: 413,
  rate_limited: 429,
  secret_missing: 503,
  sender_config_missing: 503,
  signature_missing: 401,
  signature_invalid: 401,
  invalid_json: 400,
  wrong_object: 400,
  sender_mismatch: 403,
  forward_failed: 502,
};

function reject(
  reason: RejectionReason,
  clientKey: string,
  onRejected: GatewayDeps["onRejected"],
  detail?: string
): GatewayOutcome {
  onRejected({ reason, clientKey, detail });
  return { action: "reject", status: REJECT_STATUS[reason], reason };
}

/** Pulls the first delivery's messages without trusting any sender field. */
function readMessages(payload: MetaPayload): {
  phoneNumberId: string | null;
  messages: NormalizedMessage[];
} {
  const change = payload.entry?.[0]?.changes?.[0]?.value;
  const phoneNumberId = change?.metadata?.phone_number_id ?? null;
  const names = new Map<string, string | null>();
  for (const contact of change?.contacts ?? []) {
    if (contact.wa_id) {
      names.set(contact.wa_id, contact.profile?.name ?? null);
    }
  }
  const messages: NormalizedMessage[] = [];
  for (const message of change?.messages ?? []) {
    if (!(message.id && message.from)) {
      continue;
    }
    messages.push({
      id: message.id,
      from: message.from,
      text: message.text?.body ?? "",
      phoneNumberId: phoneNumberId ?? "",
      profileName: names.get(message.from) ?? null,
      timestamp: message.timestamp ?? null,
    });
  }
  return { phoneNumberId, messages };
}

export async function processDelivery(
  input: {
    rawBody: string;
    signature: string | null;
    clientKey: string;
  },
  deps: GatewayDeps
): Promise<GatewayOutcome> {
  const { rawBody, signature, clientKey } = input;
  const verify = deps.verify ?? verifyHmacSha256;
  const maxBytes = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  // 1. Cheap guards first: an oversized or abusive caller never reaches crypto.
  if (Buffer.byteLength(rawBody, "utf8") > maxBytes) {
    return reject("payload_too_large", clientKey, deps.onRejected);
  }
  if (await deps.isRateLimited(clientKey)) {
    return reject("rate_limited", clientKey, deps.onRejected);
  }

  // 2. Configuration must exist; a missing secret never means "allow".
  const secrets = (deps.appSecret ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  if (secrets.length === 0) {
    return reject("secret_missing", clientKey, deps.onRejected);
  }

  // 3. Signature: missing and invalid are both refusals. A tampered body changes
  //    the digest, so it lands here too.
  if (!signature) {
    return reject("signature_missing", clientKey, deps.onRejected);
  }
  if (!secrets.some((secret) => verify(rawBody, signature, secret))) {
    return reject("signature_invalid", clientKey, deps.onRejected);
  }

  // 4. Only now is the body trustworthy enough to parse.
  let payload: MetaPayload;
  try {
    payload = JSON.parse(rawBody) as MetaPayload;
  } catch {
    return reject("invalid_json", clientKey, deps.onRejected);
  }
  if (payload.object !== "whatsapp_business_account") {
    return reject("wrong_object", clientKey, deps.onRejected);
  }

  // 5. Sender identity is server-side configuration, never the payload.
  if (!deps.expectedPhoneNumberId) {
    return reject("sender_config_missing", clientKey, deps.onRejected);
  }
  const { phoneNumberId, messages } = readMessages(payload);
  if (phoneNumberId && phoneNumberId !== deps.expectedPhoneNumberId) {
    return reject("sender_mismatch", clientKey, deps.onRejected, phoneNumberId);
  }

  if (messages.length === 0) {
    // Status-only or empty deliveries are acknowledged without downstream work.
    return { action: "duplicate", messageIds: [] };
  }

  // 6. Idempotency: one claim per Meta message id, first delivery wins.
  const claimed: string[] = [];
  for (const message of messages) {
    if (await deps.claim(message.id)) {
      claimed.push(message.id);
    }
  }
  if (claimed.length === 0) {
    return { action: "duplicate", messageIds: messages.map((m) => m.id) };
  }

  // 7. Forward only after verification and claiming.
  const forwarded = await deps.forward(rawBody, claimed);
  if (!forwarded) {
    // Release so Meta's retry can be processed instead of being swallowed.
    for (const id of claimed) {
      await deps.release(id);
    }
    return reject("forward_failed", clientKey, deps.onRejected);
  }

  return {
    action: "forward",
    messageIds: claimed,
    messages: messages.filter((m) => claimed.includes(m.id)),
  };
}
