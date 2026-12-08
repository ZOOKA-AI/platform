import "server-only";
import { guardedFetch } from "@/lib/studio/outbound-guard";

export type N8nValidationResult = {
  ok: boolean;
  workflowCount?: number;
  error?: "unreachable" | "unauthorized" | "bad_response";
};

/**
 * Checks a user's own n8n instance with their own API key before storing it, so
 * a mistyped URL or a revoked key is caught at save time instead of silently
 * failing later inside an agent run.
 */
export async function validateN8nCredentials(
  baseUrl: string,
  apiKey: string
): Promise<N8nValidationResult> {
  try {
    const response = await guardedFetch(`${baseUrl}/api/v1/workflows?limit=250`, {
      headers: { "X-N8N-API-KEY": apiKey, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    }, { env: { ...process.env, COMFYUI_ALLOW_PRIVATE_NETWORK: "0" } });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, error: "unauthorized" };
    }
    if (!response.ok) {
      return { ok: false, error: "bad_response" };
    }
    const payload = await response.json().catch(() => null);
    if (!Array.isArray(payload?.data)) {
      return { ok: false, error: "bad_response" };
    }
    return {
      ok: true,
      workflowCount: payload.data.length,
    };
  } catch {
    return { ok: false, error: "unreachable" };
  }
}
