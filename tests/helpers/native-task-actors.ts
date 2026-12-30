import type postgres from "postgres";
import { encryptTokens } from "@/lib/integrations/catalog";

export const NATIVE_TASK_USER_A = "80000000-0000-4000-8000-000000000001";
export const NATIVE_TASK_USER_B = "80000000-0000-4000-8000-000000000002";

export function nativeTaskUser(organizationId: string): string {
  return organizationId === "11111111-1111-4111-8111-111111111111"
    ? NATIVE_TASK_USER_A
    : NATIVE_TASK_USER_B;
}

/** A local entitlement for a fixture that exercises a paid tool with stubbed I/O. */
export function nativeTaskBilling() {
  return {
    subscription: {
      plan: "pro",
      status: "active",
      periodEnd: new Date(Date.now() + 86_400_000),
      externalSubscriptionId: null,
    },
    usage: { messages: 0, agentRuns: 0 },
  };
}

/** Real stored consent, encrypted by the application; no environment fallback. */
export async function seedNativePersonalToken(
  admin: postgres.Sql,
  organizationId: string,
  token = "synthetic-personal-worker-token"
) {
  await admin`insert into personal_integration_connection
    (organization_id, user_id, provider_id, source, encrypted_tokens, status)
    values (${organizationId}, ${nativeTaskUser(organizationId)}, 'github', 'token',
      ${encryptTokens({ accessToken: token })}, 'connected')
    on conflict (organization_id, user_id, provider_id) do update set
      connection_id = gen_random_uuid(), encrypted_tokens = excluded.encrypted_tokens,
      status = 'connected', revoked_at = null, expires_at = null`;
}

export async function seedNativeTaskActors(
  admin: postgres.Sql,
  organizations: string[]
) {
  for (const organizationId of organizations) {
    const userId = nativeTaskUser(organizationId);
    const email = `native-worker-${userId.slice(-1)}@example.invalid`;
    await admin`insert into "Organization" (id, name)
      values (${organizationId}, 'Native worker fixture') on conflict do nothing`;
    await admin`insert into "User" (id, email)
      values (${userId}, ${email}) on conflict do nothing`;
    await admin`insert into "OrganizationMember" ("organizationId", "userId", role)
      values (${organizationId}, ${userId}, 'owner') on conflict do nothing`;
  }
}
