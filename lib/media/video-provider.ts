import { studioQuoteUsd } from "@/lib/studio/spend-precision";
import {
  falCancel,
  falResult,
  falStatus,
  isFalConfigured,
  submitFal,
  type FalStatus,
  type FalSubmitReceipt,
} from "@/lib/studio/gateway/fal";

/**
 * The single place that knows how a video job is priced, submitted, polled and
 * cancelled on fal.ai.
 *
 * Model choice is deliberate: minimax h3-max-turbo is the cheapest published
 * video endpoint on fal at 0.015 USD per output second (fal.ai/pricing, read
 * 30.11.2026), and it exists for both text-to-video and image-to-video, so one
 * price rule covers both modes. Every id and price can be overridden by env
 * without touching code, because provider catalogues and prices move.
 *
 * Nothing here decides whether spending is allowed: that stays in the tools and
 * in the paid switch, so a caller cannot bypass the gate by importing this file.
 */

export type VideoMode = "text" | "image";

/** fal bills video by output second; this is the published rate for the default model. */
export const VIDEO_PRICE_USD_PER_SECOND = 0.015;

export const VIDEO_MODEL_FALLBACKS: Record<VideoMode, string> = {
  text: "minimax/h3-max-turbo/text-to-video",
  image: "minimax/h3-max-turbo/image-to-video",
};

export function videoModelFor(
  mode: VideoMode,
  env: Record<string, string | undefined> = process.env
): string {
  const override =
    mode === "image" ? env.FAL_VIDEO_I2V_MODEL?.trim() : env.FAL_VIDEO_MODEL?.trim();
  return override || VIDEO_MODEL_FALLBACKS[mode];
}

export function videoPricePerSecond(
  env: Record<string, string | undefined> = process.env
): number {
  const raw = Number(env.FAL_VIDEO_PRICE_PER_SECOND ?? "");
  return Number.isFinite(raw) && raw > 0 ? raw : VIDEO_PRICE_USD_PER_SECOND;
}

/** Reserve at the precision of MediaJob without understating a positive quote. */
export function estimateVideoCost(
  seconds: number,
  env: Record<string, string | undefined> = process.env
): number {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  return studioQuoteUsd(videoPricePerSecond(env), safe);
}

export type VideoReadiness = {
  ready: boolean;
  provider: "fal";
  missingEnv: string[];
  detail: string;
};

export function videoProviderReadiness(
  env: Record<string, string | undefined> = process.env
): VideoReadiness {
  const configured = isFalConfigured(env);
  return {
    ready: configured,
    provider: "fal",
    missingEnv: configured ? [] : ["FAL_KEY"],
    detail: configured
      ? "FAL_KEY is present. fal publishes no free catalogue call, so the first billed submit is what proves the key."
      : "FAL_KEY is missing, so no video provider can be called. Add it in Vercel (Production) and redeploy.",
  };
}

export async function submitVideoJob(input: {
  mode: VideoMode;
  prompt: string;
  imageUrl?: string | null;
  seconds: number;
  model?: string | null;
}): Promise<{ model: string; receipt: FalSubmitReceipt }> {
  const model = input.model?.trim() || videoModelFor(input.mode);
  if (input.mode === "image" && !input.imageUrl) {
    throw new Error("image-to-video needs an imageUrl");
  }
  const payload: Record<string, unknown> = {
    prompt: input.prompt,
    duration: String(input.seconds),
  };
  if (input.mode === "image") payload.image_url = input.imageUrl;
  const receipt = await submitFal(model, payload);
  return { model, receipt };
}

function readUrl(value: unknown): string | null {
  if (typeof value === "string" && /^https:\/\//i.test(value)) return value;
  if (value && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    for (const key of ["url", "video_url", "src"]) {
      const found = readUrl(rec[key]);
      if (found) return found;
    }
  }
  return null;
}

/** fal returns the file under video.url on most video models; scan a few shapes. */
export function extractVideoUrl(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const direct = readUrl(root.video) || readUrl(root.output);
  if (direct) return direct;
  const videos = root.videos;
  if (Array.isArray(videos)) {
    for (const item of videos) {
      const found = readUrl(item);
      if (found) return found;
    }
  }
  return null;
}

export type VideoPoll =
  | { state: "IN_QUEUE" | "IN_PROGRESS"; videoUrl: null; queuePosition: number | null }
  | { state: "COMPLETED"; videoUrl: string | null; queuePosition: null }
  | { state: "FAILED" | "CANCELLED"; videoUrl: null; queuePosition: null };

export async function pollVideoJob(receipt: FalSubmitReceipt): Promise<VideoPoll> {
  const status: FalStatus = await falStatus(receipt);
  if (status.status === "IN_QUEUE" || status.status === "IN_PROGRESS") {
    return { state: status.status, videoUrl: null, queuePosition: status.queuePosition };
  }
  if (status.status === "COMPLETED") {
    const result = await falResult(receipt);
    return { state: "COMPLETED", videoUrl: extractVideoUrl(result), queuePosition: null };
  }
  return { state: status.status, videoUrl: null, queuePosition: null };
}

export async function cancelVideoJob(
  receipt: FalSubmitReceipt
): Promise<{ cancelled: boolean }> {
  return falCancel(receipt);
}

export function parseReceipt(raw: string | null | undefined): FalSubmitReceipt | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FalSubmitReceipt>;
    if (!parsed.requestId || !parsed.statusUrl || !parsed.responseUrl) return null;
    return {
      requestId: String(parsed.requestId),
      statusUrl: String(parsed.statusUrl),
      responseUrl: String(parsed.responseUrl),
      cancelUrl: parsed.cancelUrl ? String(parsed.cancelUrl) : null,
      queuePosition: typeof parsed.queuePosition === "number" ? parsed.queuePosition : null,
    };
  } catch {
    return null;
  }
}
