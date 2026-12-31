/** Gateway and SDK wrappers can put a billing refusal below a retryable 429/5xx. */
export function isBillingRefusal(error: unknown): boolean {
  const pending = [error];
  const seen = new Set<unknown>();
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === "string") {
      if (
        /\b(?:quota_for_entity_exceeded|insufficient_quota|insufficient_credits|payment_required)\b/i.test(
          value
        )
      ) {
        return true;
      }
      continue;
    }
    if (!value || typeof value !== "object" || seen.has(value)) {
      continue;
    }
    seen.add(value);
    const record = value as Record<string, unknown>;
    if (
      [record.statusCode, record.status].some((v) => v === 402 || v === "402")
    ) {
      return true;
    }
    pending.push(
      record.cause,
      record.lastError,
      record.error,
      record.data,
      record.response,
      record.code,
      record.type,
      record.message,
      record.responseBody
    );
    if (Array.isArray(record.errors)) {
      for (const item of record.errors) {
        pending.push(item);
      }
    }
  }
  return false;
}

/** Never carry the provider payload or its retry policy into UI and audit handlers. */
export function billingRefusalError() {
  return Object.assign(new Error("Provider billing refused the request."), {
    statusCode: 402,
    isRetryable: false,
  });
}
