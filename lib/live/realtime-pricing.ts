// USD per million tokens, in thousandths of a dollar. One token at this
// rate costs that many nanodollars. Source: developers.openai.com/api/docs/pricing.
export const REALTIME_PREFERRED_MODEL = "gpt-realtime-2.1-mini";

const MINI_RATES = {
  audioInput: 10_000,
  cachedAudioInput: 300,
  audioOutput: 20_000,
  textInput: 600,
  cachedTextInput: 60,
  textOutput: 2400,
  imageInput: 800,
  cachedImageInput: 80,
} as const;

/** Mutually exclusive token counts, normalized from trusted provider records. */
type RealtimeUsage = Record<keyof typeof MINI_RATES, number>;

/** Price model tokens only. The caller must account for tools separately. */
export function realtimeTokenCostMicros(
  model: string,
  usage: RealtimeUsage
): number {
  if (model !== REALTIME_PREFERRED_MODEL) {
    throw new Error("Realtime model has no verified rate.");
  }
  let nanos = 0n;
  for (const key of Object.keys(MINI_RATES) as (keyof RealtimeUsage)[]) {
    const tokens = usage[key];
    if (!Number.isSafeInteger(tokens) || tokens < 0) {
      throw new Error("Invalid Realtime usage.");
    }
    nanos += BigInt(tokens) * BigInt(MINI_RATES[key]);
  }
  const micros = (nanos + 999n) / 1000n;
  if (micros > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Realtime cost exceeds supported range.");
  }
  return Number(micros);
}
