import "server-only";

import {
  getIntegrationTokenBundle,
  markConnectionError,
  type PersonalCredentialVersion,
  updateIntegrationTokensIfUnchanged,
} from "@/lib/integrations/catalog";
import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
  integrationActor,
} from "@/lib/integrations/db-phase";

const ADS_API = "https://adsapi.snapchat.com/v1";
const TOKEN_URL = "https://accounts.snapchat.com/login/oauth2/access_token";

export const SNAPCHAT_NOT_CONNECTED =
  "Snapchat is not connected for this workspace. Connect it from Settings → Integrations (paste the Marketing API token, optionally as access_token|refresh_token).";

interface Credentials {
  accessToken: string;
  refreshToken: string | null;
  userId: string;
  connectionId: string;
  encryptedTokens: string;
}

/**
 * Snap Marketing API access tokens live one hour. The connect form accepts
 * `access_token` or `access_token|refresh_token`; the refresh half is kept so
 * the token can be renewed with the app credentials instead of expiring.
 */
function splitPastedToken(value: string) {
  const [access, refresh] = value.split("|");
  return {
    accessToken: (access ?? "").trim(),
    refreshToken: refresh?.trim() || null,
  };
}

export async function getSnapchatCredentials(
  workspaceId: string,
  userId: string | null
): Promise<Credentials | null> {
  const bundle = await getIntegrationTokenBundle(
    workspaceId,
    "snapchat",
    userId
  );
  const tokens = bundle?.tokens;
  if (!tokens || !bundle || !userId) {
    return null;
  }
  const stored =
    typeof tokens.accessToken === "string" ? tokens.accessToken : "";
  const fromField =
    typeof tokens.refreshToken === "string" && tokens.refreshToken
      ? tokens.refreshToken
      : null;
  const split = splitPastedToken(stored);
  if (!split.accessToken) {
    return null;
  }
  return {
    accessToken: split.accessToken,
    refreshToken: fromField ?? split.refreshToken,
    userId,
    connectionId: bundle.connectionId,
    encryptedTokens: bundle.encryptedTokens,
  };
}

export function snapTokenParts(value: string) {
  return splitPastedToken(value);
}

async function refreshAccessToken(
  workspaceId: string,
  credentials: Credentials,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
): Promise<string | null> {
  const actor = integrationActor(runDb, workspaceId);
  const refreshToken = credentials.refreshToken;
  if (!actor || actor.userId !== credentials.userId || !refreshToken) {
    return null;
  }
  const clientId = process.env.SNAPCHAT_CLIENT_ID ?? process.env.SNAP_CLIENT_ID;
  const clientSecret =
    process.env.SNAPCHAT_CLIENT_SECRET ?? process.env.SNAP_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return null;
  }
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  try {
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }).toString(),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      return null;
    }
    const payload = (await response.json()) as {
      access_token?: string;
      refresh_token?: string;
    };
    if (!payload.access_token) {
      return null;
    }
    const nextRefresh = payload.refresh_token ?? refreshToken;
    const saved = await runDb(() =>
      updateIntegrationTokensIfUnchanged({
        workspaceId,
        userId: actor.userId,
        connectionId: credentials.connectionId,
        previousEncryptedTokens: credentials.encryptedTokens,
        providerId: "snapchat",
        tokens: {
          accessToken: payload.access_token,
          refreshToken: nextRefresh,
          tokenType: "bearer",
        },
        scopes: ["snapchat-marketing-api"],
        expiresAt: null,
      })
    );
    if (saved) {
      return payload.access_token;
    }
    const current = await runDb(() =>
      getSnapchatCredentials(workspaceId, actor.userId)
    );
    return current?.accessToken ?? null;
  } catch {
    return null;
  }
}

/**
 * Renews the stored Snapchat access token when the caller has a refresh half.
 *
 * Snap Marketing API access tokens live one hour, so a probe that only reads the
 * stored token reports a healthy connection as 401 an hour after consent. The
 * connect card accepts `access_token|refresh_token` and this is what makes that
 * second half worth asking for.
 */
export async function renewSnapchatAccessToken(
  workspaceId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
): Promise<string | null> {
  const credentials = await runDb(() =>
    getSnapchatCredentials(
      workspaceId,
      integrationActor(runDb, workspaceId)?.userId ?? null
    )
  );
  if (!credentials?.refreshToken) {
    return null;
  }
  return refreshAccessToken(workspaceId, credentials, runDb);
}

type SnapResult =
  { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

async function snapGet(
  workspaceId: string,
  path: string,
  runDb: IntegrationDbPhase
): Promise<SnapResult> {
  const credentials = await runDb(() =>
    getSnapchatCredentials(
      workspaceId,
      integrationActor(runDb, workspaceId)?.userId ?? null
    )
  );
  if (!credentials) {
    return { ok: false, error: SNAPCHAT_NOT_CONNECTED };
  }
  let errorVersion: PersonalCredentialVersion = credentials;
  const call = async (token: string) => {
    const response = await fetch(`${ADS_API}${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    return response;
  };

  try {
    let response = await call(credentials.accessToken);
    if (response.status === 401 && credentials.refreshToken) {
      const renewed = await refreshAccessToken(workspaceId, credentials, runDb);
      if (renewed) {
        const current = await runDb(() =>
          getSnapchatCredentials(workspaceId, credentials.userId)
        );
        if (!current || current.accessToken !== renewed) {
          return { ok: false, error: SNAPCHAT_NOT_CONNECTED };
        }
        errorVersion = current;
        response = await call(renewed);
      }
    }
    const text = await response.text();
    const payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!response.ok) {
      const message =
        (typeof payload.debug_message === "string" && payload.debug_message) ||
        (typeof payload.display_message === "string" &&
          payload.display_message) ||
        `Snapchat API returned ${response.status}`;
      await runDb(() =>
        markConnectionError(
          workspaceId,
          "snapchat",
          message,
          integrationActor(runDb, workspaceId)?.userId ?? null,
          errorVersion
        )
      );
      return { ok: false, error: message };
    }
    return { ok: true, data: payload };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Snapchat request failed";
    return { ok: false, error: message };
  }
}

function asString(value: unknown) {
  return typeof value === "string" ? value : null;
}

export async function getSnapchatOverview(
  workspaceId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  const orgs = await snapGet(workspaceId, "/me/organizations", runDb);
  if (!orgs.ok) {
    return orgs;
  }
  const orgRows = (orgs.data.organizations as unknown[]) ?? [];
  const organization = orgRows
    .map(
      (row) => (row as { organization?: Record<string, unknown> }).organization
    )
    .filter((value): value is Record<string, unknown> => Boolean(value))[0];
  if (!organization) {
    return {
      ok: false as const,
      error: "This Snapchat token is not attached to any organization.",
    };
  }
  const organizationId = asString(organization.id);
  const accounts = organizationId
    ? await snapGet(
        workspaceId,
        `/organizations/${organizationId}/adaccounts`,
        runDb
      )
    : null;
  const adAccounts = (
    (accounts && accounts.ok ? (accounts.data.adaccounts as unknown[]) : []) ??
    []
  )
    .map((row) => (row as { adaccount?: Record<string, unknown> }).adaccount)
    .filter((value): value is Record<string, unknown> => Boolean(value))
    .map((account) => ({
      id: asString(account.id),
      name: asString(account.name),
      status: asString(account.status),
      currency: asString(account.currency),
      timezone: asString(account.timezone),
    }));

  return {
    ok: true as const,
    data: {
      organizationId,
      organizationName: asString(organization.name),
      country: asString(organization.country),
      adAccounts,
    },
  };
}

export async function listSnapchatCampaigns(
  workspaceId: string,
  options: { adAccountId?: string; limit?: number } = {},
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  const overview = await getSnapchatOverview(workspaceId, runDb);
  if (!overview.ok) {
    return overview;
  }
  const adAccounts = overview.data.adAccounts.filter(
    (account) => account.id
  ) as { id: string; name: string | null }[];
  const targets = options.adAccountId
    ? adAccounts.filter((account) => account.id === options.adAccountId)
    : adAccounts.slice(0, 3);
  if (targets.length === 0) {
    return {
      ok: false as const,
      error: options.adAccountId
        ? "That ad account id is not on this Snapchat organization."
        : "This Snapchat organization has no ad accounts.",
    };
  }

  const limit = Math.min(Math.max(options.limit ?? 10, 1), 25);
  const campaigns: Record<string, unknown>[] = [];
  for (const account of targets) {
    const result = await snapGet(
      workspaceId,
      `/adaccounts/${account.id}/campaigns`,
      runDb
    );
    if (!result.ok) {
      return result;
    }
    for (const row of (result.data.campaigns as unknown[]) ?? []) {
      const campaign = (row as { campaign?: Record<string, unknown> }).campaign;
      if (!campaign) {
        continue;
      }
      campaigns.push({
        id: asString(campaign.id),
        name: asString(campaign.name),
        status: asString(campaign.status),
        objective: asString(campaign.objective),
        startTime: asString(campaign.start_time),
        endTime: asString(campaign.end_time),
        adAccountId: account.id,
        adAccountName: account.name,
      });
    }
  }

  return {
    ok: true as const,
    data: {
      organizationName: overview.data.organizationName,
      total: campaigns.length,
      campaigns: campaigns.slice(0, limit),
    },
  };
}

/**
 * Campaign performance for a window. Snap returns spend in micro-currency
 * (1_000_000 = one currency unit) and only for campaigns that actually ran, so
 * the totals below are sums over what the API returned.
 */
export async function getSnapchatCampaignStats(
  workspaceId: string,
  options: { days?: number; adAccountId?: string; limit?: number } = {},
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  const overview = await getSnapchatOverview(workspaceId, runDb);
  if (!overview.ok) {
    return overview;
  }
  const accounts = overview.data.adAccounts.filter((account) => account.id) as {
    id: string;
    name: string | null;
    currency: string | null;
  }[];
  const targets = options.adAccountId
    ? accounts.filter((account) => account.id === options.adAccountId)
    : accounts.slice(0, 2);
  if (targets.length === 0) {
    return {
      ok: false as const,
      error: options.adAccountId
        ? "That ad account id is not on this Snapchat organization."
        : "This Snapchat organization has no ad accounts.",
    };
  }

  const days = Math.min(Math.max(options.days ?? 30, 1), 90);
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 10);
  const end = new Date();
  const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
  const startTime = `${start.toISOString().slice(0, 10)}T00:00:00.000Z`;
  const endTime = `${end.toISOString().slice(0, 10)}T00:00:00.000Z`;

  interface StatRow {
    campaignId: string;
    campaignName: string | null;
    status: string | null;
    impressions: number;
    swipes: number;
    spend: number;
    adAccountName: string | null;
  }
  const rows: StatRow[] = [];
  let currency: string | null = null;

  for (const account of targets) {
    currency = currency ?? account.currency;
    const campaigns = await snapGet(
      workspaceId,
      `/adaccounts/${account.id}/campaigns`,
      runDb
    );
    if (!campaigns.ok) {
      return campaigns;
    }
    const ids = ((campaigns.data.campaigns as unknown[]) ?? [])
      .map((row) => (row as { campaign?: Record<string, unknown> }).campaign)
      .filter((value): value is Record<string, unknown> => Boolean(value))
      .slice(0, limit);

    for (const campaign of ids) {
      const campaignId = asString(campaign.id);
      if (!campaignId) {
        continue;
      }
      const query = new URLSearchParams({
        start_time: startTime,
        end_time: endTime,
        granularity: "TOTAL",
        fields: "impressions,spend,swipes",
      }).toString();
      const stats = await snapGet(
        workspaceId,
        `/campaigns/${campaignId}/stats?${query}`,
        runDb
      );
      if (!stats.ok) {
        return stats;
      }
      const totals = ((stats.data.total_stats as unknown[]) ?? [])
        .map(
          (row) => (row as { total_stat?: Record<string, unknown> }).total_stat
        )
        .filter((value): value is Record<string, unknown> => Boolean(value))[0];
      const numbers = (totals?.stats as Record<string, unknown>) ?? {};
      rows.push({
        campaignId,
        campaignName: asString(campaign.name),
        status: asString(campaign.status),
        impressions:
          typeof numbers.impressions === "number" ? numbers.impressions : 0,
        swipes: typeof numbers.swipes === "number" ? numbers.swipes : 0,
        spend:
          typeof numbers.spend === "number"
            ? Math.round((numbers.spend / 1_000_000) * 100) / 100
            : 0,
        adAccountName: account.name,
      });
    }
  }

  const totals = rows.reduce(
    (sum, row) => ({
      impressions: sum.impressions + row.impressions,
      swipes: sum.swipes + row.swipes,
      spend: Math.round((sum.spend + row.spend) * 100) / 100,
    }),
    { impressions: 0, swipes: 0, spend: 0 }
  );

  return {
    ok: true as const,
    data: {
      organizationName: overview.data.organizationName,
      window: { days, startTime, endTime },
      currency,
      totals,
      campaigns: rows,
    },
  };
}
