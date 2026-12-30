import "server-only";

import {
  getIntegrationTokenBundle,
  markConnectionError,
} from "@/lib/integrations/catalog";
import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
  integrationActor,
} from "@/lib/integrations/db-phase";

const BASE = "https://api.improvmx.com/v3";

export const IMPROVMX_NOT_CONNECTED =
  "ImprovMX is not connected for this workspace. Connect it from Settings → Integrations with an ImprovMX API key.";

interface ImapAlias {
  alias: string;
  forward: string;
}
interface ImapDomain {
  domain: string;
  display?: string;
  active?: boolean;
  aliases?: ImapAlias[];
}

async function imapGet(
  workspaceId: string,
  path: string,
  runDb: IntegrationDbPhase
) {
  const bundle = await runDb(() =>
    getIntegrationTokenBundle(
      workspaceId,
      "improvmx",
      integrationActor(runDb, workspaceId)?.userId ?? null
    )
  );
  const tokens = bundle?.tokens;
  const token =
    tokens && typeof tokens.accessToken === "string" ? tokens.accessToken : "";
  if (!bundle || !token) {
    return { ok: false as const, error: IMPROVMX_NOT_CONNECTED };
  }
  try {
    const response = await fetch(`${BASE}${path}`, {
      headers: {
        Authorization: `Basic ${token}`,
        Accept: "application/json",
        "User-Agent": "zooka-ai",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401 || response.status === 403) {
      const message = "ImprovMX rejected the API key";
      await runDb(() =>
        markConnectionError(
          workspaceId,
          "improvmx",
          message,
          integrationActor(runDb, workspaceId)?.userId ?? null,
          bundle
        )
      );
      return { ok: false as const, error: message };
    }
    if (!response.ok) {
      return {
        ok: false as const,
        error: `ImprovMX returned ${response.status}`,
      };
    }
    return {
      ok: true as const,
      data: (await response.json()) as Record<string, unknown>,
    };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : "ImprovMX request failed",
    };
  }
}

export async function listEmailDomains(
  workspaceId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  const result = await imapGet(workspaceId, "/domains/", runDb);
  if (!result.ok) {
    return result;
  }
  const rows = Array.isArray(result.data.domains)
    ? (result.data.domains as ImapDomain[])
    : [];
  return {
    ok: true as const,
    data: {
      count: rows.length,
      domains: rows.map((domain) => ({
        domain: domain.domain,
        active: domain.active ?? null,
        aliasCount: Array.isArray(domain.aliases) ? domain.aliases.length : 0,
        aliases: (domain.aliases ?? []).map((alias) => ({
          alias: alias.alias,
          forward: alias.forward,
        })),
      })),
    },
  };
}

export async function getEmailDomain(
  workspaceId: string,
  domain: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  const clean = domain.trim().toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(clean)) {
    return { ok: false as const, error: "That does not look like a domain." };
  }
  const result = await imapGet(workspaceId, `/domains/${clean}`, runDb);
  if (!result.ok) {
    return result;
  }
  const record = (result.data.domain as ImapDomain | undefined) ?? null;
  if (!record) {
    return {
      ok: false as const,
      error: `No ImprovMX domain found for ${clean}.`,
    };
  }
  return {
    ok: true as const,
    data: {
      domain: record.domain,
      active: record.active ?? null,
      aliases: (record.aliases ?? []).map((alias) => ({
        alias: alias.alias,
        forward: alias.forward,
      })),
    },
  };
}
