import { setTimeout as delay } from "node:timers/promises";
import type { LanguageModelMiddleware } from "ai";

import { billingRefusalError, isBillingRefusal } from "./provider-billing";

const DEFAULT_RETRY_SECONDS = 60;
const MAX_RETRY_DELAY_MS = 3000;

function errorChain(error: unknown) {
  const chain: Record<string, unknown>[] = [];
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const item = current as Record<string, unknown>;
    chain.push(item);
    current = item.cause;
  }
  return chain;
}

export function rateLimitRetrySeconds(error: unknown): number | null {
  const chain = errorChain(error);
  if (
    !chain.some(
      (item) => item.statusCode === 429 || item.name === "GatewayRateLimitError"
    )
  ) {
    return null;
  }
  for (const item of chain) {
    const headers = item.responseHeaders as Record<string, string> | undefined;
    const value = headers?.["retry-after"];
    if (!value) {
      continue;
    }
    const seconds = Number(value);
    const milliseconds = Number.isFinite(seconds)
      ? seconds * 1000
      : Date.parse(value) - Date.now();
    if (Number.isFinite(milliseconds) && milliseconds >= 0) {
      return Math.max(1, Math.ceil(milliseconds / 1000));
    }
  }
  return DEFAULT_RETRY_SECONDS;
}

export const demoRetryMiddleware: LanguageModelMiddleware = {
  specificationVersion: "v3",
  wrapStream: async ({ doStream, params }) => {
    try {
      return await doStream();
    } catch (error) {
      if (isBillingRefusal(error)) {
        throw billingRefusalError();
      }
      const seconds = rateLimitRetrySeconds(error);
      if (seconds === null) {
        throw error;
      }
      if (seconds * 1000 <= MAX_RETRY_DELAY_MS) {
        await delay(seconds * 1000, undefined, { signal: params.abortSignal });
        try {
          return await doStream();
        } catch (retryError) {
          if (isBillingRefusal(retryError)) {
            throw billingRefusalError();
          }
          if (rateLimitRetrySeconds(retryError) === null) {
            throw retryError;
          }
          throw new Error("Demo rate limited", { cause: retryError });
        }
      }
      throw new Error("Demo rate limited", { cause: error });
    }
  },
};

export function demoBusyMessage(seconds: number, lang: "ar" | "en") {
  return lang === "ar"
    ? `الخدمة مشغولة الآن. حاول مرة أخرى بعد ${seconds} ثانية.`
    : `The service is busy. Please try again in ${seconds} seconds.`;
}
