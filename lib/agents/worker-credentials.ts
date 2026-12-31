import "server-only";

import { getWorkspaceConnection } from "@/lib/agents/command-center";
import { isUuid } from "@/lib/db/tenant";
import { getPersonalWorkspaceSecretValue } from "@/lib/db/workspace-secrets";
import { decryptTokens } from "@/lib/integrations/catalog";
import { secretName } from "@/lib/workspace/secrets/validation";

/**
 * Every credential is bound to the task's persisted person AND workspace.
 * Neither an old workspace row nor a platform environment token is an account
 * owned by that person. Missing, expired and unreadable credentials fail closed.
 */

export interface ResolvedCredential {
  ok: true;
  token: string;
  source: "personal";
}

export interface CredentialRefusal {
  ok: false;
  error:
    | "not_connected"
    | "credential_missing"
    | "credential_malformed"
    | "credential_unreadable"
    | "actor_required"
    | "credential_expired";
  detail: string;
}

const ANSI_C_QUOTED = /^\s*\$\s*'/;
const HAS_WHITESPACE_OR_QUOTES = /[\s"']/;

function inspect(raw: unknown): CredentialRefusal | null {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return {
      ok: false,
      error: "credential_missing",
      detail: "The stored connection holds no access token.",
    };
  }
  if (ANSI_C_QUOTED.test(raw) || raw.includes("$'")) {
    return {
      ok: false,
      error: "credential_malformed",
      detail:
        "The stored token is wrapped in ANSI-C quoting ($'...'). The worker will not rewrite it: correct the value where it is stored.",
    };
  }
  if (HAS_WHITESPACE_OR_QUOTES.test(raw)) {
    return {
      ok: false,
      error: "credential_malformed",
      detail:
        "The stored token contains whitespace or quote characters. Correct it where it is stored.",
    };
  }
  return null;
}

function pickToken(tokens: Record<string, unknown>): unknown {
  return (
    tokens.accessToken ?? tokens.access_token ?? tokens.token ?? tokens.bearer
  );
}

/** Explicit secret references must belong to the persisted actor. */
export async function resolveNamedWorkspaceCredential(
  organizationId: string,
  name: unknown,
  userId: string
): Promise<ResolvedCredential | CredentialRefusal> {
  if (!isUuid(userId)) {
    return {
      ok: false,
      error: "actor_required",
      detail: "Recreate this task from your signed-in account.",
    };
  }
  if (!secretName.safeParse(name).success) {
    return {
      ok: false,
      error: "credential_malformed",
      detail: "Invalid workspace secret name.",
    };
  }
  try {
    const raw = await getPersonalWorkspaceSecretValue(
      organizationId,
      name as string,
      userId
    );
    if (raw === null) {
      return {
        ok: false,
        error: "credential_missing",
        detail:
          "Save this named secret again from your signed-in account before running a personal probe.",
      };
    }
    const problem = inspect(raw);
    return problem ?? { ok: true, token: raw, source: "personal" };
  } catch {
    return {
      ok: false,
      error: "credential_unreadable",
      detail: "Your stored secret could not be read.",
    };
  }
}

export async function resolveWorkspaceCredential(
  organizationId: string,
  providerId: string,
  userId: string,
  now: number = Date.now()
): Promise<ResolvedCredential | CredentialRefusal> {
  if (!isUuid(userId)) {
    return {
      ok: false,
      error: "actor_required",
      detail: "Recreate this task from your signed-in account.",
    };
  }
  try {
    const row = await getWorkspaceConnection(
      organizationId,
      providerId,
      userId
    );
    if (!row) {
      return {
        ok: false,
        error: "not_connected",
        detail: `Connect your own ${providerId} account to continue.`,
      };
    }
    if (
      row.status !== "connected" ||
      (row.tokenExpiresAt && row.tokenExpiresAt.getTime() <= now)
    ) {
      return {
        ok: false,
        error: "credential_expired",
        detail: `Reconnect your ${providerId} account before retrying.`,
      };
    }
    const raw = pickToken(
      decryptTokens(row.encryptedTokens) as Record<string, unknown>
    );
    const problem = inspect(raw);
    return problem ?? { ok: true, token: raw as string, source: "personal" };
  } catch {
    return {
      ok: false,
      error: "credential_unreadable",
      detail: "Your connection could not be read. Reconnect before retrying.",
    };
  }
}
