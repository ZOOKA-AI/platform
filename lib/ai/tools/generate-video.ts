import { tool } from "ai";
import { z } from "zod";
import {
  attachVideoJobReceipt,
  getVideoJobState,
  reserveVideoJob,
  settleVideoJob,
} from "@/lib/db/queries";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import {
  cancelVideoJob,
  estimateVideoCost,
  parseReceipt,
  pollVideoJob,
  submitVideoJob,
  VIDEO_PROMPT_MAX_LENGTH,
  type VideoMode,
  videoModelFor,
  videoProviderReadiness,
} from "@/lib/media/video-provider";
import { jobDiagnostic, readJobDiagnostic } from "@/lib/studio/job-diagnostics";
import {
  paidGenerationEnabled,
  spendCapUsd,
  videoMonthlyCapUsd,
} from "@/lib/studio/paid-switch";

/**
 * Video generation for the chat agent.
 *
 * The order of the gates is the whole point of this file: provider ready, then
 * paid switch, then budget, and only then a submit. A job row is written with the
 * estimate the user was shown, and the provider receipt is stored with it so a
 * later poll or cancel reaches the same fal request.
 *
 * A queued job is never reported as a finished video. Only the MediaJob row, after
 * the provider says COMPLETED and a url exists, becomes COMPLETED.
 */

export type MediaJobState =
  "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED" | "CANCELLED";

export const CANCELLED_ERROR = "cancelled_by_user";

export function mapJobState(
  status: string,
  error?: string | null
): MediaJobState {
  if (status === "succeeded") {
    return "COMPLETED";
  }
  if (status === "queued") {
    return "QUEUED";
  }
  if (status === "running") {
    return "PROCESSING";
  }
  if (status === "failed") {
    return error === CANCELLED_ERROR ? "CANCELLED" : "FAILED";
  }
  return "FAILED";
}

const NOT_A_VIDEO_NOTE =
  "A job id is not a video. Report the state exactly as returned and never describe a film that was not produced.";

export type GenerateVideoResult =
  | {
      state: "NOT_CONFIGURED";
      provider: string;
      missingEnv: string[];
      error: string;
      modelNote: string;
    }
  | {
      state: "BLOCKED";
      reason:
        | "paid_disabled"
        | "spend_cap"
        | "monthly_cap"
        | "provider_balance"
        | "provider_auth";
      error: string;
      jobId?: string;
      estimatedCostUsd?: number;
      capUsd?: number;
      spentUsd?: number;
      modelNote: string;
    }
  | { state: "FAILED"; error: string; jobId?: string; modelNote: string }
  | {
      state: "QUEUED";
      jobId: string | null;
      requestId: string;
      provider: string;
      model: string;
      seconds: number;
      estimatedCostUsd: number;
      modelNote: string;
    };

export async function generateVideoForAgent(input: {
  organizationId: string;
  userId: string;
  prompt: string;
  seconds?: number;
  mode?: VideoMode;
  imageUrl?: string | null;
}): Promise<GenerateVideoResult> {
  const seconds = input.seconds ?? 5;
  const mode: VideoMode = input.mode === "image" ? "image" : "text";

  const readiness = videoProviderReadiness();
  if (!readiness.ready) {
    return {
      state: "NOT_CONFIGURED",
      provider: readiness.provider,
      missingEnv: readiness.missingEnv,
      error: readiness.detail,
      modelNote: NOT_A_VIDEO_NOTE,
    };
  }

  if (!paidGenerationEnabled()) {
    return {
      state: "BLOCKED",
      reason: "paid_disabled",
      error:
        "The video provider bills per second and paid generation is switched off, so nothing was submitted.",
      modelNote: NOT_A_VIDEO_NOTE,
    };
  }

  const estimatedCostUsd = estimateVideoCost(seconds);
  const capUsd = spendCapUsd();
  if (capUsd === 0 || estimatedCostUsd > capUsd) {
    return {
      state: "BLOCKED",
      reason: "spend_cap",
      error: `The estimate ${estimatedCostUsd} USD is above the workspace cap ${capUsd} USD, so nothing was submitted.`,
      estimatedCostUsd,
      capUsd,
      modelNote: NOT_A_VIDEO_NOTE,
    };
  }

  if (mode === "image" && !input.imageUrl) {
    return {
      state: "FAILED",
      error: "image-to-video needs an imageUrl.",
      modelNote: NOT_A_VIDEO_NOTE,
    };
  }

  // Reserve before calling the provider: the month-to-date budget is checked
  // and the job row exists first, so no billed request can go untracked.
  const monthlyCapUsd = videoMonthlyCapUsd();
  if (monthlyCapUsd === 0) {
    return {
      state: "BLOCKED",
      reason: "monthly_cap",
      error:
        "The monthly video spending limit is zero or invalid, so nothing was submitted.",
      estimatedCostUsd,
      capUsd: monthlyCapUsd,
      modelNote: NOT_A_VIDEO_NOTE,
    };
  }
  const reservation = await runInTenantPhase(input, () =>
    reserveVideoJob({
      organizationId: input.organizationId,
      prompt: input.prompt,
      provider: "fal",
      model: videoModelFor(mode),
      estimatedCostUsd,
      monthlyCapUsd,
    })
  );
  if (!reservation.id) {
    return {
      state: "BLOCKED",
      reason: "monthly_cap",
      error: `This workspace has used ${reservation.spentUsd} USD of its ${monthlyCapUsd} USD monthly video budget; a ${estimatedCostUsd} USD clip would exceed it, so nothing was submitted.`,
      estimatedCostUsd,
      capUsd: monthlyCapUsd,
      spentUsd: reservation.spentUsd,
      modelNote: NOT_A_VIDEO_NOTE,
    };
  }
  const jobId = reservation.id;

  let submitted: Awaited<ReturnType<typeof submitVideoJob>>;
  try {
    submitted = await submitVideoJob({
      mode,
      prompt: input.prompt,
      imageUrl: input.imageUrl ?? null,
      seconds,
    });
  } catch (error) {
    // The reserved job is closed at zero cost (nothing was billed), then the
    // refusal is classified as before: out of credit / bad key -> BLOCKED,
    // anything else -> FAILED.
    const failure = classifyProviderFailure(error);
    const providerCode =
      typeof error === "object" && error !== null && "code" in error
        ? error.code
        : null;
    const providerStatus =
      typeof error === "object" && error !== null && "status" in error
        ? error.status
        : null;
    const diagnosticCode =
      providerCode === "timeout"
        ? "timeout"
        : (failure.state === "BLOCKED" &&
              failure.reason === "provider_balance") ||
            providerStatus === 402
          ? "provider_balance"
          : (failure.state === "BLOCKED" &&
                failure.reason === "provider_auth") ||
              providerCode === "unauthorized" ||
              providerStatus === 401 ||
              providerStatus === 403
            ? "provider_auth"
            : "provider_rejected";
    await runInTenantPhase(input, () =>
      settleVideoJob({
        id: jobId,
        organizationId: input.organizationId,
        status: "failed",
        error: jobDiagnostic(diagnosticCode),
        costUsd: 0,
      })
    ).catch(() => null);
    return { ...failure, jobId, modelNote: NOT_A_VIDEO_NOTE };
  }

  const attached = await runInTenantPhase(input, () =>
    attachVideoJobReceipt({
      id: jobId,
      organizationId: input.organizationId,
      providerRef: JSON.stringify(submitted.receipt),
      model: submitted.model,
    })
  );
  if (!attached) {
    throw new Error("video_job_receipt_missing");
  }

  return {
    state: "QUEUED",
    jobId,
    requestId: submitted.receipt.requestId,
    provider: "fal",
    model: submitted.model,
    seconds,
    estimatedCostUsd,
    modelNote: NOT_A_VIDEO_NOTE,
  };
}

export type MediaJobReadResult =
  | { state: "NOT_FOUND"; error: string }
  | {
      state: MediaJobState;
      jobId: string;
      assetUrl: string | null;
      error: string | null;
      diagnostic?: ReturnType<typeof readJobDiagnostic>;
      model?: string | null;
      costUsd?: number | null;
      queuePosition?: number | null;
    };

export async function readMediaJobForAgent(input: {
  organizationId: string;
  userId: string;
  jobId: string;
  refresh?: boolean;
}): Promise<MediaJobReadResult> {
  const job = await runInTenantPhase(input, () =>
    getVideoJobState(input.jobId, input.organizationId)
  );
  if (!job) {
    return {
      state: "NOT_FOUND",
      error: "No media job with that id belongs to this workspace.",
    };
  }

  const storedError = typeof job.error === "string" ? job.error : null;
  let state = mapJobState(String(job.status), storedError);
  const assetUrl = typeof job.assetUrl === "string" ? job.assetUrl : null;
  let queuePosition: number | null = null;
  const model = typeof job.model === "string" ? job.model : null;
  const costUsd =
    job.costUsd === null || job.costUsd === undefined
      ? null
      : Number(job.costUsd);

  const receipt = parseReceipt(
    typeof job.providerRef === "string" ? job.providerRef : null
  );
  const refresh = input.refresh !== false;

  if (
    refresh &&
    receipt &&
    job.provider === "fal" &&
    (state === "QUEUED" || state === "PROCESSING")
  ) {
    try {
      const poll = await pollVideoJob(receipt);
      if (poll.state === "COMPLETED") {
        const settled = await runInTenantPhase(input, () =>
          settleVideoJob({
            id: input.jobId,
            organizationId: input.organizationId,
            status: "succeeded",
            assetUrl: poll.videoUrl,
          })
        );
        // A concurrent cancellation/settlement may have won while polling. The
        // persisted state wins; reread without another provider request.
        if (!settled) {
          return readMediaJobForAgent({ ...input, refresh: false });
        }
        return {
          state: "COMPLETED",
          jobId: input.jobId,
          assetUrl: poll.videoUrl,
          error: poll.videoUrl
            ? null
            : "The provider finished without returning a video url.",
          model,
          costUsd,
        };
      }
      if (poll.state === "FAILED" || poll.state === "CANCELLED") {
        const diagnostic =
          poll.state === "FAILED" ? jobDiagnostic("provider_rejected") : null;
        const settled = await runInTenantPhase(input, () =>
          settleVideoJob({
            id: input.jobId,
            organizationId: input.organizationId,
            status: "failed",
            error: diagnostic ?? "provider_cancelled",
          })
        );
        if (!settled) {
          return readMediaJobForAgent({ ...input, refresh: false });
        }
        return {
          state: poll.state === "CANCELLED" ? "CANCELLED" : "FAILED",
          jobId: input.jobId,
          assetUrl: null,
          error: `The provider reported ${poll.state}.`,
          diagnostic: readJobDiagnostic(diagnostic),
          model,
          costUsd,
        };
      }
      state = poll.state === "IN_QUEUE" ? "QUEUED" : "PROCESSING";
      queuePosition = poll.queuePosition;
    } catch (error) {
      // A failed poll changes nothing: the stored row is still the truth.
      const detail = error instanceof Error ? error.message : "unknown error";
      return {
        state,
        jobId: input.jobId,
        assetUrl,
        error: `Status check failed: ${detail}. The job state is unchanged.`,
        model,
        costUsd,
      };
    }
  }

  return {
    state,
    jobId: input.jobId,
    assetUrl,
    error: storedError,
    diagnostic: readJobDiagnostic(storedError),
    model,
    costUsd,
    queuePosition,
  };
}

export async function cancelMediaJobForAgent(input: {
  organizationId: string;
  userId: string;
  jobId: string;
}): Promise<{
  state: MediaJobState | "NOT_FOUND";
  jobId: string;
  cancelled: boolean;
  providerCancelled?: boolean;
  note?: string;
}> {
  const job = await runInTenantPhase(input, () =>
    getVideoJobState(input.jobId, input.organizationId)
  );
  if (!job) {
    return { state: "NOT_FOUND", jobId: input.jobId, cancelled: false };
  }

  const current = mapJobState(
    String(job.status),
    typeof job.error === "string" ? job.error : null
  );
  if (
    current === "COMPLETED" ||
    current === "FAILED" ||
    current === "CANCELLED"
  ) {
    return {
      state: current,
      jobId: input.jobId,
      cancelled: false,
      note: "The job already finished, so there was nothing to cancel.",
    };
  }

  const receipt = parseReceipt(
    typeof job.providerRef === "string" ? job.providerRef : null
  );
  let providerCancelled = false;
  if (receipt) {
    try {
      providerCancelled = (await cancelVideoJob(receipt)).cancelled;
    } catch {
      providerCancelled = false;
    }
  }

  const settled = await runInTenantPhase(input, () =>
    settleVideoJob({
      id: input.jobId,
      organizationId: input.organizationId,
      status: "failed",
      error: CANCELLED_ERROR,
    })
  );
  if (!settled) {
    const stored = await readMediaJobForAgent({ ...input, refresh: false });
    return {
      state: stored.state,
      jobId: input.jobId,
      cancelled: false,
      providerCancelled,
      note: "The stored job changed while cancellation was in progress. Its current state is returned.",
    };
  }

  return {
    state: "CANCELLED",
    jobId: input.jobId,
    cancelled: true,
    providerCancelled,
    note: providerCancelled
      ? "The provider accepted the cancellation."
      : "The job is cancelled here; the provider did not confirm a cancellation.",
  };
}

export function createGenerateVideo({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  return tool({
    description:
      "Generate a real AI video from a text prompt, or animate an existing image, through the fal.ai video provider. Returns a job id and an honest state: QUEUED, PROCESSING, COMPLETED, FAILED, BLOCKED or NOT_CONFIGURED. Never describe a video as ready until getVideoGenerationStatus returns COMPLETED with an assetUrl.",
    inputSchema: z.object({
      prompt: z
        .string()
        .min(3)
        .max(VIDEO_PROMPT_MAX_LENGTH)
        .describe(
          `What the video should show, in English. Up to ${VIDEO_PROMPT_MAX_LENGTH} characters; preserve the requested details.`
        ),
      seconds: z
        .number()
        .int()
        .min(2)
        .max(10)
        .optional()
        .describe("Clip length in seconds. Default 5."),
      mode: z
        .enum(["text", "image"])
        .optional()
        .describe("text for a new clip, image to animate a picture."),
      imageUrl: z
        .string()
        .url()
        .optional()
        .describe("Source image for image mode."),
    }),
    execute: async ({ prompt, seconds, mode, imageUrl }) =>
      generateVideoForAgent({
        organizationId,
        userId,
        prompt,
        seconds,
        mode,
        imageUrl,
      }),
  });
}

export function createGetVideoGenerationStatus({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  return tool({
    description:
      "Read the real state of a video or image media job by its job id. Polls the provider when the job is still running and stores the finished url. Use this instead of guessing progress.",
    inputSchema: z.object({ jobId: z.string().uuid() }),
    execute: async ({ jobId }) =>
      readMediaJobForAgent({ organizationId, userId, jobId }),
  });
}

export function createGetImageGenerationStatus({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  return tool({
    description:
      "Read the real state of an image job by its job id, from the same media job store the video tools use.",
    inputSchema: z.object({ jobId: z.string().uuid() }),
    execute: async ({ jobId }) =>
      readMediaJobForAgent({ organizationId, userId, jobId }),
  });
}

export function createCancelVideoGeneration({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  return tool({
    description:
      "Cancel a queued or running video job. Tries the provider cancellation first and reports whether the provider confirmed it.",
    inputSchema: z.object({ jobId: z.string().uuid() }),
    execute: async ({ jobId }) =>
      cancelMediaJobForAgent({ organizationId, userId, jobId }),
  });
}

/**
 * A provider that refuses because the account is out of credit is not a failure of the request:
 * the same call succeeds once the balance is topped up. Naming that separately keeps the model from
 * telling the user their prompt was wrong, and keeps it from pretending a video exists.
 */
export function classifyProviderFailure(error: unknown):
  | {
      state: "BLOCKED";
      reason: "provider_balance" | "provider_auth";
      error: string;
    }
  | { state: "FAILED"; error: string } {
  const message = error instanceof Error ? error.message : String(error);
  if (
    /exhausted balance|insufficient (funds|balance)|payment required|\b402\b/i.test(
      message
    )
  ) {
    return {
      state: "BLOCKED",
      reason: "provider_balance",
      error:
        "The video provider is refusing because its account has no credit. No video was generated and nothing was charged. The workspace owner has to top up the provider balance before this can run.",
    };
  }
  if (/unauthori[sz]ed|invalid (key|token)|\b401\b|\b403\b/i.test(message)) {
    return {
      state: "BLOCKED",
      reason: "provider_auth",
      error:
        "The video provider rejected the credential. No video was generated and nothing was charged. An owner has to fix the provider key before this can run.",
    };
  }
  return { state: "FAILED", error: `provider submit failed: ${message}` };
}
