import "server-only";

import { hasIntegrationAccessToken } from "@/lib/integrations/catalog";
import { probeIntegration } from "@/lib/integrations/connectors/probe";
import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
  integrationActor,
} from "@/lib/integrations/db-phase";
import { getFacebookPage } from "@/lib/integrations/facebook/graph";
import { getGoogleAuthorizedProviders } from "@/lib/integrations/google-drive/server";
import { listEmailDomains } from "@/lib/integrations/improvmx/api";
import { getInstagramProfile } from "@/lib/integrations/instagram/graph";
import { getLinkedInProfile } from "@/lib/integrations/linkedin/api";
import { isN8nConnected } from "@/lib/integrations/n8n/store";
import { INTEGRATION_PLAYBOOKS } from "@/lib/integrations/playbooks";
import { listGoogleAdsCustomers } from "@/lib/integrations/ryze/api";
import { getSnapchatOverview } from "@/lib/integrations/snapchat/api";
import { getTelegramAdsAccount } from "@/lib/integrations/telegram-ads/api";
import { getTelegramBot } from "@/lib/integrations/telegram-bot/api";
import { getTiktokConnectionView } from "@/lib/integrations/tiktok/store";

type VerifyResult = { ok: true; data: unknown } | { ok: false; error: string };

export interface IntegrationReadiness {
  providerId: string;
  connected: boolean;
  /** True only when a live provider call answered with real data. */
  verified: boolean;
  detail: string;
  selfServe: boolean;
}

/**
 * One live proof per provider, run against the workspace's own stored
 * credential. A stored token is not evidence: only an answered provider call
 * counts, so this is what the agent quotes when a tenant asks "هل الربط شغال؟".
 */
const VERIFIERS: Record<
  string,
  (workspaceId: string, runDb: IntegrationDbPhase) => Promise<VerifyResult>
> = {
  instagram: (id, runDb) => getInstagramProfile(id, runDb),
  meta: (id, runDb) => getFacebookPage(id, runDb),
  linkedin: (id, runDb) => getLinkedInProfile(id, runDb),
  snapchat: (id, runDb) => getSnapchatOverview(id, runDb),
  telegram_ads: (id, runDb) => getTelegramAdsAccount(id, runDb),
  telegram_bot: (id, runDb) => getTelegramBot(id, runDb),
  improvmx: (id, runDb) => listEmailDomains(id, runDb),
  google_ads: (id, runDb) => listGoogleAdsCustomers(id, runDb),
  tiktok: async (id, runDb) => {
    const result = await probeIntegration({
      workspaceId: id,
      providerId: "tiktok",
      runDb,
    });
    return result.ok
      ? { ok: true, data: { account: result.account, ...result.detail } }
      : { ok: false, error: result.error ?? "تعذّر التحقق من اتصال TikTok." };
  },
};

function summarize(data: unknown) {
  if (typeof data === "string") {
    return data.slice(0, 300);
  }
  try {
    const text = JSON.stringify(data);
    return text.length > 400 ? `${text.slice(0, 400)}…` : text;
  } catch {
    return "answered";
  }
}

// Connected means a usable, unexpired, unrevoked access token (#504), read inside the DB phase.
async function hasStoredCredential(
  workspaceId: string,
  providerId: string,
  runDb: IntegrationDbPhase
) {
  const actor = integrationActor(runDb, workspaceId);
  if (!actor) {
    return false;
  }
  try {
    if (["google_drive", "gmail", "google_calendar"].includes(providerId)) {
      return (await getGoogleAuthorizedProviders(workspaceId, runDb)).includes(
        providerId
      );
    }
    if (providerId === "n8n") {
      return runDb(() => isN8nConnected(workspaceId, actor.userId));
    }
    if (
      providerId === "tiktok" &&
      (await runDb(() => getTiktokConnectionView(workspaceId, actor.userId)))
        .connected
    ) {
      return true;
    }
    return await runDb(() =>
      hasIntegrationAccessToken(workspaceId, providerId, actor.userId)
    );
  } catch {
    return false;
  }
}

export async function checkIntegrationReadiness(
  workspaceId: string,
  providerId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
): Promise<IntegrationReadiness> {
  const playbook = INTEGRATION_PLAYBOOKS.find(
    (entry) => entry.providerId === providerId
  );
  const selfServe = playbook?.selfServe ?? false;
  const verifier = VERIFIERS[providerId];
  if (!verifier) {
    const connected = await hasStoredCredential(workspaceId, providerId, runDb);
    return {
      providerId,
      connected,
      verified: false,
      detail: connected
        ? "الاعتماد محفوظ، ولا يوجد فحص حيّ لهذا المزوّد بعد."
        : "غير مربوط، ولا يوجد فحص حيّ لهذا المزوّد بعد.",
      selfServe,
    };
  }
  const result = await verifier(workspaceId, runDb);
  if (result.ok) {
    return {
      providerId,
      connected: true,
      verified: true,
      detail: summarize(result.data),
      selfServe,
    };
  }
  const connected = await hasStoredCredential(workspaceId, providerId, runDb);
  return {
    providerId,
    connected,
    verified: false,
    detail: result.error,
    selfServe,
  };
}

export async function listIntegrationReadiness(
  workspaceId: string,
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
) {
  const providerIds = INTEGRATION_PLAYBOOKS.map((entry) => entry.providerId);
  const results: IntegrationReadiness[] = [];
  for (const providerId of providerIds) {
    results.push(
      await checkIntegrationReadiness(workspaceId, providerId, runDb)
    );
  }
  return results;
}
