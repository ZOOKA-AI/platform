/**
 * Whether the AI Gateway account can call the models that need credit ("credit" in registry.ts).
 *
 * Readiness is computed, never declared: on 2026-12-11 the account was on the gateway's free
 * tier, and Claude, Gemini 3.1 Pro and Grok 4.20 each answered "Free tier users do not have
 * access to this model". Instead of a flag someone must remember to flip, the server asks the
 * gateway with one short request to the cheapest credit model and keeps the answer for a while.
 * Until a probe succeeds, every credit model stays unavailable.
 *
 * The state is per server instance, like the circuit breaker in health.ts. A probe costs well
 * under a thousandth of a cent, and runs at most once per TTL per instance.
 */
import { isAccessDeniedError } from "./health";

/** The cheapest model that needs credit (USD 0.10 / 0.50 per million tokens on 2026-12-11). */
export const CREDIT_PROBE_MODEL = "anthropic/claude-haiku-5.5";

const ACTIVE_TTL_MS = 30 * 60_000;
const REFUSED_TTL_MS = 10 * 60_000;
const UNKNOWN_TTL_MS = 2 * 60_000;

export type GatewayCreditProbe = () => Promise<void>;
export type GatewayCreditState = "active" | "free_tier" | "unknown";

let state: { value: GatewayCreditState; until: number } | null = null;
let inFlight: Promise<GatewayCreditState> | null = null;

export function gatewayCreditActive(now = Date.now()): boolean {
  return state?.value === "active" && state.until > now;
}

export function gatewayCreditState(now = Date.now()): GatewayCreditState {
  return state && state.until > now ? state.value : "unknown";
}

/** A credit model was refused at request time: stop offering credit models straight away. */
export function markGatewayCreditRefused(now = Date.now()) {
  state = { value: "free_tier", until: now + REFUSED_TTL_MS };
}

/**
 * Ask the gateway once if the cached answer has expired. Never throws: a network or provider
 * failure leaves the credit models unavailable ("unknown") and is retried after a short wait.
 */
export async function refreshGatewayCredit(
  probe: GatewayCreditProbe | null,
  now = Date.now(),
): Promise<GatewayCreditState> {
  if (state && state.until > now) return state.value;
  if (!probe) return "unknown";
  if (inFlight) return inFlight;
  inFlight = (async () => {
    let value: GatewayCreditState;
    try {
      await probe();
      value = "active";
    } catch (error) {
      value = isAccessDeniedError(error instanceof Error ? error.message : String(error))
        ? "free_tier"
        : "unknown";
    }
    const ttl = value === "active" ? ACTIVE_TTL_MS : value === "free_tier" ? REFUSED_TTL_MS : UNKNOWN_TTL_MS;
    state = { value, until: Date.now() + ttl };
    return value;
  })();
  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

export function resetGatewayCredit() {
  state = null;
  inFlight = null;
}
