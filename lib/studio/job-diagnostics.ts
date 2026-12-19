import { db } from "@/lib/db/queries";
import { mediaJob } from "@/lib/db/schema";
import { StudioError } from "@/lib/studio/errors";

const details = {
  engine_missing: "A required media engine is unavailable.",
  ffmpeg_failed: "The media encoder failed.",
  unreadable_media: "The media probe could not read the file.",
  tts_failed: "The speech engine failed.",
  encode_failed: "The speech audio encoder failed.",
  voice_not_configured: "The speech voice is not configured.",
  voice_file_missing: "The speech voice files are unavailable.",
  storage_failed: "Media storage failed.",
  storage_not_configured: "Media storage is not configured.",
  timeout: "The media operation timed out.",
  provider_balance: "The provider account has insufficient balance.",
  provider_auth: "The provider rejected its credentials.",
  provider_rejected: "The provider rejected the request.",
  studio_failed: "The studio operation failed.",
} as const;

export type DiagnosticCode = keyof typeof details;

export function jobDiagnostic(code: DiagnosticCode): string {
  return JSON.stringify({ code, detail: details[code].slice(0, 300) });
}

export function readJobDiagnostic(value: string | null) {
  if (!value) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null || !("code" in parsed)) {
      return null;
    }
    const code = parsed.code;
    if (typeof code !== "string" || !Object.hasOwn(details, code)) {
      return null;
    }
    return {
      code: code as DiagnosticCode,
      detail: details[code as DiagnosticCode],
    };
  } catch {
    return null;
  }
}

export function processFailure(
  error: unknown,
  fallback: DiagnosticCode
): DiagnosticCode {
  if (typeof error === "object" && error !== null) {
    if ("code" in error && error.code === "ENOENT") {
      return "engine_missing";
    }
    if (
      ("code" in error && error.code === "ETIMEDOUT") ||
      ("killed" in error && error.killed === true)
    ) {
      return "timeout";
    }
  }
  return fallback;
}

export async function withStudioJob<T>(
  organizationId: string,
  operation: "studio_edit" | "studio_render" | "studio_tts",
  run: () => Promise<T>
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    await recordStudioFailure(organizationId, operation, error);
    throw error;
  }
}

export async function recordStudioFailure(
  organizationId: string,
  operation: "studio_edit" | "studio_render" | "studio_tts" | "studio_upload",
  error: unknown
) {
  const code =
    error instanceof StudioError && Object.hasOwn(details, error.code)
      ? (error.code as DiagnosticCode)
      : "studio_failed";
  try {
    const [job] = await db.transaction((tx) =>
      tx
        .insert(mediaJob)
        .values({
          organizationId,
          actionType: operation,
          prompt: "",
          status: "failed",
          error: jobDiagnostic(code),
        })
        .returning({ id: mediaJob.id })
    );
    if (error instanceof StudioError && job) {
      error.jobId = job.id;
    }
    return job?.id;
  } catch {
    // Preserve the original operation error when diagnostics cannot be saved.
  }
}
