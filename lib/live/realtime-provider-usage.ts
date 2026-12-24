import type { realtimeTokenCostMicros } from "./realtime-pricing";

type Usage = Parameters<typeof realtimeTokenCostMicros>[1];
type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as RecordValue)
    : undefined;
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid provider token count.");
  }
  return value;
}

/** Normalize a trusted sideband response.done event. All totals must reconcile. */
export function parseRealtimeProviderUsage(event: unknown): {
  responseId: string;
  usage: Usage;
} {
  const envelope = record(event);
  const response = record(envelope?.response);
  const stats = record(response?.usage);
  const input = record(stats?.input_token_details);
  const output = record(stats?.output_token_details);
  const cached = record(input?.cached_tokens_details);
  if (
    envelope?.type !== "response.done" ||
    typeof response?.id !== "string" ||
    !response.id ||
    !stats ||
    !input ||
    !output
  ) {
    throw new Error("Incomplete Realtime provider usage.");
  }

  const audio = count(input.audio_tokens ?? 0);
  const text = count(input.text_tokens ?? 0);
  const image = count(input.image_tokens ?? 0);
  const cachedAudio = count(cached?.audio_tokens ?? 0);
  const cachedText = count(cached?.text_tokens ?? 0);
  const cachedImage = count(cached?.image_tokens ?? 0);
  const audioOutput = count(output.audio_tokens ?? 0);
  const textOutput = count(output.text_tokens ?? 0);
  if (
    cachedAudio > audio ||
    cachedText > text ||
    cachedImage > image ||
    cachedAudio + cachedText + cachedImage !==
      count(input.cached_tokens ?? 0) ||
    audio + text + image !== count(stats.input_tokens) ||
    audioOutput + textOutput !== count(stats.output_tokens)
  ) {
    throw new Error("Provider usage totals do not reconcile.");
  }

  return {
    responseId: response.id,
    usage: {
      audioInput: audio - cachedAudio,
      cachedAudioInput: cachedAudio,
      audioOutput,
      textInput: text - cachedText,
      cachedTextInput: cachedText,
      textOutput,
      imageInput: image - cachedImage,
      cachedImageInput: cachedImage,
    },
  };
}

export type RealtimeProviderUsageEvent =
  | { type: "response.created"; responseId: string }
  | { type: "response.done"; responseId: string; usage: Usage };

/** Project billing fields before retaining provider events. */
export function projectRealtimeProviderUsageEvent(
  event: unknown
): RealtimeProviderUsageEvent | null {
  const envelope = record(event);
  if (
    envelope?.type !== "response.created" &&
    envelope?.type !== "response.done"
  ) {
    return null;
  }
  const responseId = record(envelope.response)?.id;
  if (
    typeof responseId !== "string" ||
    !responseId ||
    responseId.length > 128
  ) {
    throw new Error("Invalid Realtime provider response ID.");
  }
  return envelope.type === "response.created"
    ? { type: envelope.type, responseId }
    : { type: envelope.type, ...parseRealtimeProviderUsage(event) };
}

/**
 * A complete capture spans the server-owned sideband connection from before
 * the SDP answer is returned until the provider closes the call. A worker
 * that restarted or disconnected during the call must flag its capture as
 * incomplete, so an unknown charge keeps its reservation.
 */
export function totalRealtimeProviderUsage(capture: {
  complete: boolean;
  events: readonly RealtimeProviderUsageEvent[];
}): Usage | null {
  if (!capture.complete) {
    return null;
  }

  const started = new Set<string>();
  const completed = new Map<string, Usage>();
  const totals: Usage = {
    audioInput: 0,
    cachedAudioInput: 0,
    audioOutput: 0,
    textInput: 0,
    cachedTextInput: 0,
    textOutput: 0,
    imageInput: 0,
    cachedImageInput: 0,
  };
  const fields = Object.keys(totals) as (keyof Usage)[];

  for (const event of capture.events) {
    const { responseId } = event;
    if (event.type === "response.created") {
      started.add(responseId);
      continue;
    }

    const { usage } = event;
    const previous = completed.get(responseId);
    if (previous) {
      if (fields.some((field) => previous[field] !== usage[field])) {
        return null;
      }
      continue;
    }

    completed.set(responseId, usage);
    for (const field of fields) {
      totals[field] = count(totals[field] + usage[field]);
    }
  }

  if (
    started.size !== completed.size ||
    [...started].some((id) => !completed.has(id))
  ) {
    return null;
  }
  return totals;
}
