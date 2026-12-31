import "server-only";

import postgres from "postgres";
import {
  assertDatabaseBinding,
  DatabaseBindingError,
  sameDatabaseTarget,
} from "./connection-policy";
import { attachPostgresPool, poolLifecycleOptions } from "./pool-lifecycle";
import { tenantScopeEnabled } from "./tenant";
import { postgresTlsOptions } from "./tls-options.mjs";

export interface AccountIdentity {
  id: string;
  email: string;
}

let connection: ReturnType<typeof postgres> | undefined;

export function accountAuthV1Enabled() {
  return process.env.ACCOUNT_AUTH_V1_ENABLED === "on";
}

function sql() {
  const url = process.env.DATABASE_URL_ACCOUNT_AUTH;
  const service = process.env.DATABASE_URL_SERVICE;
  if (!tenantScopeEnabled() || !url || !service) {
    throw new DatabaseBindingError("account_auth", "connection_required");
  }
  assertDatabaseBinding(url, "account_auth");
  assertDatabaseBinding(service, "service");
  if (!sameDatabaseTarget(url, service)) {
    throw new DatabaseBindingError(
      "account_auth",
      "different_settings_database"
    );
  }
  connection ??= attachPostgresPool(
    () =>
      postgres(url, {
        max: 2,
        prepare: false,
        ...poolLifecycleOptions(),
        ...postgresTlsOptions(url),
      }),
    "account-auth-v1"
  );
  return connection;
}

export async function findAccountIdentity(email: string) {
  return await sql()<
    AccountIdentity[]
  >`SELECT id,email FROM zooka_auth_v1.identity_by_email(${email})`;
}

export async function findAccountIdentityByActor(id: string) {
  const [row] = await sql()<AccountIdentity[]>`
    SELECT id,email FROM zooka_auth_v1.identity_by_actor(${id}::uuid)
  `;
  return row ?? null;
}

export async function readLoginCredential(email: string) {
  const [row] = await sql()<(AccountIdentity & { password: string | null })[]>`
    SELECT id,email,password FROM zooka_auth_v1.credential_by_email(${email})
  `;
  return row ?? null;
}

export async function readActorCredential(id: string) {
  const [row] = await sql()<{ password: string | null }[]>`
    SELECT zooka_auth_v1.credential_for_actor(${id}::uuid) AS password
  `;
  return row?.password ?? null;
}

export async function insertAccountIdentity(input: {
  email: string;
  password: string;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  referrer?: string | null;
}) {
  const [row] = await sql()<AccountIdentity[]>`
    SELECT id,email FROM zooka_auth_v1.register_account(
      ${input.email}, ${input.password}, ${input.source ?? null},
      ${input.medium ?? null}, ${input.campaign ?? null}, ${input.referrer ?? null}
    )
  `;
  return row ?? null;
}

export async function resolveAccountWorkspace(id: string, name: string) {
  const [row] = await sql()<{ id: string; name: string; role: string }[]>`
    SELECT id,name,role FROM zooka_auth_v1.ensure_workspace(${id}::uuid, ${name})
  `;
  return row ?? null;
}

export async function issueAccountToken(
  kind: "reset" | "verification",
  id: string,
  digest: string
) {
  const [row] = await sql()<{ expiresAt: Date }[]>`
    SELECT zooka_auth_v1.issue_token(${kind}, ${id}::uuid, ${digest}) AS "expiresAt"
  `;
  if (
    !(row?.expiresAt instanceof Date) ||
    !Number.isFinite(row.expiresAt.getTime())
  ) {
    throw new Error("account_token_issue_unavailable");
  }
  return row.expiresAt;
}

export async function resetAccountCredential(digest: string, password: string) {
  const [row] = await sql()<{ changed: boolean }[]>`
    SELECT zooka_auth_v1.reset_password(${digest}, ${password}) AS changed
  `;
  return row?.changed === true;
}

export async function lookupAccountVerification(digest: string) {
  const [row] = await sql()<
    { userId: string; usedAt: Date | null; expiresAt: Date }[]
  >`
    SELECT "userId","usedAt","expiresAt" FROM zooka_auth_v1.verification_token(${digest})
  `;
  return row ?? null;
}

export async function consumeAccountVerification(digest: string) {
  const [row] = await sql()<{ userId: string | null }[]>`
    SELECT zooka_auth_v1.confirm_email(${digest}) AS "userId"
  `;
  return row?.userId ?? null;
}

export async function accountEmailIsVerified(id: string) {
  const [row] = await sql()<{ verified: boolean }[]>`
    SELECT zooka_auth_v1.email_is_verified(${id}::uuid) AS verified
  `;
  return row?.verified === true;
}
