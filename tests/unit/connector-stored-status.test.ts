import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectorActorPhase } from "../support/connector-actor";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("@/lib/db/queries", () => ({
  db: { execute },
  adminDb: () => ({ execute }),
}));
vi.mock("@/lib/integrations/n8n/store", () => ({
  isN8nConnected: async () => false,
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getOAuthConnection: async () => null,
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleConnectionHealth: vi.fn(),
}));
vi.mock("@/lib/integrations/tiktok/store", () => ({
  getTiktokConnectionView: async () => ({ connected: false }),
  getTiktokAccess: async () => null,
}));

import { manualVercelNotice, panelState } from "@/lib/agent/connector-status";
import {
  encryptTokens,
  hasIntegrationAccessToken,
  listWorkspaceIntegrations,
} from "@/lib/integrations/catalog";
import { getConnectorDetails } from "@/lib/integrations/connectors/detail";
import { getLiveIntegrationStatus } from "@/lib/integrations/live-status";

const status = () =>
  getLiveIntegrationStatus("workspace-a", {
    googleConfigured: false,
    runDb: connectorActorPhase("workspace-a", "user-a"),
  });
function setStoredCredential(credential: string) {
  execute.mockResolvedValue([
    {
      provider_id: "whatsapp",
      connection_id: "connection-a",
      source: "token",
      status: "connected",
      account_id: null,
      account_email: null,
      display_name: null,
      avatar_url: null,
      scopes: [],
      expires_at: null,
      last_used_at: null,
      last_error: null,
      created_at: new Date(0),
      encrypted_tokens: credential,
    },
  ]);
}

beforeEach(() => {
  execute.mockReset();
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", Buffer.alloc(32, 13).toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());

describe("stored WhatsApp status", () => {
  it("rejects a malformed legacy key across reloads and surfaces without writes or credential disclosure", async () => {
    const secret = "synthetic-key-without-the-required-number";
    const encrypted = encryptTokens({ accessToken: secret });
    setStoredCredential(encrypted);
    const stored = await listWorkspaceIntegrations("workspace-a", "user-a");
    const detail = (await getConnectorDetails("workspace-a", "user-a")).get(
      "whatsapp"
    );
    for (const item of [stored[0], detail]) {
      expect(item).toMatchObject({
        status: "error",
        lastError: "invalid_credentials",
      });
      expect(JSON.stringify(item)).not.toContain(secret);
      expect(JSON.stringify(item)).not.toContain(encrypted);
    }
    expect(
      await hasIntegrationAccessToken("workspace-a", "whatsapp", "user-a")
    ).toBe(false);
    for (const result of [await status(), await status()]) {
      expect(result.connected.has("whatsapp")).toBe(false);
      expect(result.needsReconnect.has("whatsapp")).toBe(true);
      expect(result.invalidCredentials.has("whatsapp")).toBe(true);
    }
    expect(panelState({ stored: "invalid_credentials" })).toBe(
      "INVALID_CREDENTIAL"
    );
    expect(
      panelState({
        stored: "invalid_credentials",
        probe: { state: "PROVIDER_UNAVAILABLE", code: "timeout" },
      })
    ).toBe("INVALID_CREDENTIAL");
    for (const [query] of execute.mock.calls) {
      const { sql, params } = new PgDialect().sqlToQuery(query);
      expect(sql.trim()).toMatch(/^select/i);
      expect(sql).toContain("revoked_at is null");
      expect(params).toContain("workspace-a");
    }
  });

  it("fails closed without mislabeling an unreadable envelope as a malformed key", async () => {
    setStoredCredential("unreadable");
    const result = await status();
    expect(result.connected.has("whatsapp")).toBe(false);
    expect(result.invalidCredentials.has("whatsapp")).toBe(false);
  });

  it.each(["12345|synthetic-key", "12345|synthetic-key|777"])(
    "accepts a corrected credential immediately (%s)",
    async (accessToken) => {
      setStoredCredential(encryptTokens({ accessToken: "bad" }));
      expect((await status()).connected.has("whatsapp")).toBe(false);
      setStoredCredential(encryptTokens({ accessToken }));
      const result = await status();
      expect(result.connected.has("whatsapp")).toBe(true);
      expect(result.needsReconnect.has("whatsapp")).toBe(false);
      expect(result.invalidCredentials.has("whatsapp")).toBe(false);
    }
  );
});

describe("Vercel manual verification", () => {
  const verified = { credentialSource: "workspace", oneClickAvailable: false };
  it("explains a successful workspace probe without treating one-click consent as required", () => {
    expect(manualVercelNotice("vercel", verified, "ar")).toBe(
      "الاتصال اليدوي يعمل، والربط بضغطة واحدة غير متاح."
    );
    expect(manualVercelNotice("vercel", verified, "en")).toContain(
      "The manual connection works"
    );
    expect(manualVercelNotice("github", verified, "en")).toBeNull();
    expect(manualVercelNotice("vercel", undefined, "en")).toBeNull();
    expect(
      manualVercelNotice(
        "vercel",
        { ...verified, oneClickAvailable: true },
        "en"
      )
    ).toBeNull();
    expect(
      manualVercelNotice(
        "vercel",
        { ...verified, credentialSource: "oauth" },
        "en"
      )
    ).toBeNull();
  });
});
