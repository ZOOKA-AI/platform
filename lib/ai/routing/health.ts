/**
 * Per-instance circuit breaker for models. Two failures within five minutes open the circuit
 * for five minutes, and the router skips that model meanwhile. It lives in memory, so each
 * serverless instance learns on its own; that is enough to stop one instance from sending
 * every request to a model that keeps failing, without a shared store.
 */
const WINDOW_MS = 5 * 60_000;
const OPEN_MS = 5 * 60_000;
const THRESHOLD = 2;

interface State {
  failures: number[];
  openUntil: number;
}
const states = new Map<string, State>();

export function recordModelFailure(modelId: string, now = Date.now()) {
  const state = states.get(modelId) ?? { failures: [], openUntil: 0 };
  state.failures = state.failures
    .filter((at) => now - at < WINDOW_MS)
    .concat(now);
  if (state.failures.length >= THRESHOLD) {
    state.openUntil = now + OPEN_MS;
    state.failures = [];
  }
  states.set(modelId, state);
}

export function recordModelSuccess(modelId: string) {
  states.delete(modelId);
}

export function isCircuitOpen(modelId: string, now = Date.now()): boolean {
  const state = states.get(modelId);
  return Boolean(state && state.openUntil > now);
}

/**
 * A provider that refuses access ("do not have access", "not allowed", plan or tier errors)
 * will keep refusing; retrying it only adds a failed call before every fallback. Such a model is
 * skipped for six hours on this instance.
 */
const ACCESS_DENIED_MS = 6 * 60 * 60_000;
const ACCESS_DENIED_PATTERN =
  /do(?:es)? not have access|not allowed to use|free tier|requires? (?:a )?(?:paid|pro)|insufficient (?:credits|funds)|top-?up/i;
const denied = new Map<string, number>();

export function isAccessDeniedError(reason: string): boolean {
  return ACCESS_DENIED_PATTERN.test(reason);
}

export function recordModelAccessDenied(modelId: string, now = Date.now()) {
  denied.set(modelId, now + ACCESS_DENIED_MS);
}

export function isAccessDenied(modelId: string, now = Date.now()): boolean {
  const until = denied.get(modelId);
  return until !== undefined && until > now;
}

export function resetModelHealth() {
  states.clear();
  denied.clear();
}

/**
 * A single turn can have several tool steps, retries, and two stream error callbacks.
 * Count at most one failure against the catalog id (Groq's provider id can differ).
 * Abort, tool, and application errors are not proof of a bad model response.
 */
export function createTurnModelHealth(modelId: string) {
  let counted = false;
  function countOnce() {
    if (!counted) {
      counted = true;
      recordModelFailure(modelId);
    }
  }

  return {
    fallback: countOnce,
    streamError(error: unknown) {
      if (
        error instanceof Error &&
        error.name === "AI_InvalidResponseDataError"
      ) {
        countOnce();
      }
    },
  };
}
