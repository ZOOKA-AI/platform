import { pathToFileURL } from "node:url";

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const blocked = (reason) => ({ ok: false, reason });

// Operator-side check only. Never put an administrative API key in Vercel.
// A configured monthly hard cap is not proof of an instantaneous cutoff,
// available credit, or a running deadline worker.
export async function verifyProviderCap(
  { projectId, keyId, adminKey, maxCents },
  fetcher = fetch,
  now = Date.now()
) {
  if (
    typeof projectId !== "string" ||
    !ID.test(projectId) ||
    typeof keyId !== "string" ||
    !ID.test(keyId) ||
    typeof adminKey !== "string" ||
    !adminKey.trim() ||
    !Number.isSafeInteger(maxCents) ||
    maxCents < 1
  ) {
    return blocked("configuration_invalid");
  }
  try {
    const response = await fetcher(
      `https://api.openai.com/v1/organization/projects/${projectId}/api_keys/${keyId}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${adminKey}`,
          Accept: "application/json",
        },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!response.ok) {
      return blocked("provider_metadata_unavailable");
    }
    const key = await response.json();
    if (
      key?.id !== keyId ||
      key.object !== "organization.project.api_key" ||
      key.status !== "active" ||
      key.owner_project_access !== "active" ||
      key.deleted_at != null ||
      (key.expires_at != null &&
        (!Number.isSafeInteger(key.expires_at) ||
          key.expires_at <= Math.floor(now / 1000)))
    ) {
      return blocked("key_unavailable");
    }
    const cap = key.spend_limit;
    if (
      !cap ||
      cap.currency !== "USD" ||
      cap.interval !== "month" ||
      !Number.isSafeInteger(cap.threshold_amount) ||
      cap.threshold_amount < 1
    ) {
      return blocked("hard_cap_missing_or_invalid");
    }
    if (cap.threshold_amount > maxCents) {
      return blocked("hard_cap_above_approved_limit");
    }
    if (cap.enforcement?.status === "enforcing") {
      return blocked("provider_cap_reached");
    }
    if (cap.enforcement?.status !== "inactive") {
      return blocked("enforcement_state_unknown");
    }
    return {
      ok: true,
      scope: "key_cap_configuration_only",
      thresholdCents: cap.threshold_amount,
    };
  } catch {
    return blocked("provider_metadata_unavailable");
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = await verifyProviderCap({
    projectId: process.env.REALTIME_CAP_PROJECT_ID,
    keyId: process.env.REALTIME_CAP_KEY_ID,
    adminKey: process.env.OPENAI_ADMIN_API_KEY,
    maxCents: Number(process.env.REALTIME_CAP_APPROVED_CENTS),
  });
  // Never print provider payloads, key values, IDs, headers, or exception text.
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 1;
}
