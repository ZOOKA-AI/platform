import type { ExpectStatic } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/db/tenant";
import {
  commanderActiveDb,
  commanderContextEnded,
  runWithCommanderDb,
} from "@/lib/db/tenant-context";
import { encryptGoogleDriveTokens } from "@/lib/integrations/google-drive/crypto";
import { requireTestFixture } from "./require-test-fixture";

const mocks = vi.hoisted(() => ({
  phase: vi.fn(),
  catalog: {
    getIntegrationTokens: vi.fn(),
    getIntegrationUsage: vi.fn(),
    recordIntegrationUsage: vi.fn(),
    appendAudit: vi.fn(),
    markConnectionError: vi.fn(),
    listWorkspaceIntegrations: vi.fn(),
    saveIntegrationConnection: vi.fn(),
    hasIntegrationAccessToken: vi.fn(),
    getIntegrationTokenBundle: vi.fn(),
    updateIntegrationTokensIfUnchanged: vi.fn(),
  },
  oauth: {
    getStoredOAuthTokenBundle: vi.fn(),
    updateOAuthTokensIfUnchanged: vi.fn(),
    getOAuthAccessToken: vi.fn(),
    getOAuthConnection: vi.fn(),
  },
  google: {
    getGoogleDriveConnection: vi.fn(),
    updateGoogleDriveConnectionIfUnchanged: vi.fn(),
    deleteGoogleDriveConnectionIfUnchanged: vi.fn(),
    saveGoogleDriveConnection: vi.fn(),
  },
  resolveCredential: vi.fn(),
  n8nCredential: vi.fn(),
  n8nValidate: vi.fn(),
  n8nConnected: vi.fn(),
}));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: mocks.phase }));
vi.mock("@/lib/db/queries", () => mocks.google);
vi.mock("@/lib/integrations/catalog", () => mocks.catalog);
vi.mock("@/lib/integrations/tiktok/store", () => ({
  getTiktokConnectionView: async () => ({ connected: false }),
}));
vi.mock("@/lib/integrations/personal-store", () => ({
  getPersonalIntegrationConnection: async (actor: {
    organizationId: string;
    userId: string;
  }) => {
    const row = await mocks.google.getGoogleDriveConnection(
      actor.organizationId
    );
    return row ? { ...row, source: "oauth" } : null;
  },
  replacePersonalIntegrationTokens: ({
    actor,
    ...input
  }: {
    actor: { organizationId: string; userId: string };
  }) =>
    mocks.google.updateGoogleDriveConnectionIfUnchanged({
      ...input,
      organizationId: actor.organizationId,
      userId: actor.userId,
    }),
  revokePersonalIntegrationConnection: (
    actor: { organizationId: string; userId: string },
    _provider: string,
    connectionId: string,
    previousEncryptedTokens: string
  ) =>
    mocks.google.deleteGoogleDriveConnectionIfUnchanged({
      organizationId: actor.organizationId,
      userId: actor.userId,
      connectionId,
      previousEncryptedTokens,
    }),
}));
vi.mock("@/lib/integrations/oauth/store", () => mocks.oauth);
vi.mock("@/lib/agents/worker-credentials", () => ({
  resolveWorkspaceCredential: mocks.resolveCredential,
}));
vi.mock("@/lib/integrations/n8n/store", () => ({
  getN8nCredentials: mocks.n8nCredential,
  isN8nConnected: mocks.n8nConnected,
}));
vi.mock("@/lib/studio/outbound-guard", () => ({
  guardedFetch: (url: string | URL, init?: RequestInit) => fetch(url, init),
  OutboundBlocked: class extends Error {},
}));
vi.mock("@/lib/integrations/n8n/server", () => ({
  validateN8nCredentials: mocks.n8nValidate,
}));

import { createConnectorTools } from "@/lib/ai/tools/connectors";
import { createEmailRoutingTools } from "@/lib/ai/tools/email-routing";
import { createFacebookTools } from "@/lib/ai/tools/facebook";
import { createGitHubTools, githubCommitExists } from "@/lib/ai/tools/github";
import { createGoogleAdsTools } from "@/lib/ai/tools/google-ads";
import { createCalendarTools } from "@/lib/ai/tools/google-calendar";
import { createGoogleDriveTools } from "@/lib/ai/tools/google-drive";
import { createGmailTools } from "@/lib/ai/tools/google-gmail";
import { createInstagramTools } from "@/lib/ai/tools/instagram";
import { createIntegrationSetupTools } from "@/lib/ai/tools/integration-setup";
import { createLinkedInTools } from "@/lib/ai/tools/linkedin";
import { createN8nTools } from "@/lib/ai/tools/n8n";
import { createSnapchatTools } from "@/lib/ai/tools/snapchat";
import { createTelegramAdsTools } from "@/lib/ai/tools/telegram-ads";
import { createTelegramBotTools } from "@/lib/ai/tools/telegram-bot";
import { createXTools } from "@/lib/ai/tools/x";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { getFreshGitHubOAuthToken } from "@/lib/integrations/github/token-refresh";
import { getGoogleDriveAccessToken } from "@/lib/integrations/google-drive/server";
import {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_GMAIL_SCOPE,
} from "@/lib/integrations/google-drive/token-response";

// These tests keep the real async-context lifecycle and real tool/provider code.
// Only persistence, transaction completion and HTTP are simulated. The separate
// PostgreSQL suite proves runInTenantPhase's actual commit and RLS behavior.
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const actors = new Map([
  [ORG_A, USER_A],
  [ORG_B, USER_B],
]);
const GOOGLE_KEY = Buffer.alloc(32, 7).toString("base64");
type PhaseHandle = TenantContext & { phase: number };
interface Tool {
  execute: (input: unknown, options: unknown) => Promise<unknown>;
}
let sequence = 0;
let failCommit = -1;
let seen: PhaseHandle[] = [];
let stored = new Map<string, Record<string, unknown>>();

function assertDb(expect: ExpectStatic, workspaceId: string): PhaseHandle {
  const handle = commanderActiveDb() as PhaseHandle | null;
  expect(handle, "credential/state query requires a live phase").not.toBeNull();
  expect(handle?.organizationId).toBe(workspaceId);
  expect(handle?.userId).toBe(actors.get(workspaceId));
  expect(commanderContextEnded()).toBe(false);
  return requireTestFixture(handle);
}
function key(org: string, provider: string) {
  return `${org}:${provider}`;
}
function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
function fakeHttp(
  expect: ExpectStatic,
  handler: (url: string, init: RequestInit) => Response | Promise<Response>
) {
  const fetcher = vi.fn(async (url: string | URL, init: RequestInit = {}) => {
    expect(
      commanderActiveDb(),
      "provider I/O must not retain a DB transaction"
    ).toBeNull();
    return handler(String(url), init);
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
async function endedRequest<T>(
  expect: ExpectStatic,
  work: () => Promise<T>
): Promise<T> {
  let release!: () => void;
  const signal = new Promise<void>((resolve) => {
    release = resolve;
  });
  let pending!: Promise<T>;
  await runWithCommanderDb(
    { organizationId: ORG_A, userId: USER_A, phase: -1 },
    async () => {
      pending = signal.then(() => {
        expect(commanderContextEnded()).toBe(true);
        expect(commanderActiveDb()).toBeNull();
        return work();
      });
    }
  );
  release();
  return pending;
}
function execute(tool: unknown, input: unknown = {}) {
  return (tool as Tool).execute(input, {});
}
function encryptedGoogle(accessToken: string, expiresAt: number) {
  return encryptGoogleDriveTokens(
    JSON.stringify({
      accessToken,
      refreshToken: "synthetic-refresh",
      expiresAt,
      scope: GOOGLE_DRIVE_SCOPE,
    }),
    GOOGLE_KEY
  );
}

beforeEach(({ expect }) => {
  vi.clearAllMocks();
  sequence = 0;
  failCommit = -1;
  seen = [];
  stored = new Map();
  // A supplied caller-owned lifetime stays active until our simulated COMMIT.
  mocks.phase.mockImplementation(
    async (context: TenantContext, work: () => Promise<unknown>) => {
      expect(commanderActiveDb()).toBeNull();
      const handle = { ...context, phase: ++sequence };
      seen.push(handle);
      const lifetime = { active: true };
      try {
        const value = await runWithCommanderDb(handle, work, lifetime);
        await Promise.resolve();
        if (handle.phase === failCommit) {
          throw new Error("synthetic_commit_failed");
        }
        return value;
      } finally {
        lifetime.active = false;
      }
    }
  );
  mocks.catalog.getIntegrationTokens.mockImplementation(
    async (org: string, provider: string) => {
      assertDb(expect, org);
      return stored.get(key(org, provider)) ?? null;
    }
  );
  mocks.catalog.getIntegrationTokenBundle.mockImplementation(
    async (org: string, provider: string, userId: string) => {
      expect(userId).toBe(actors.get(org));
      const tokens = await mocks.catalog.getIntegrationTokens(
        org,
        provider,
        userId
      );
      if (!tokens) {
        return null;
      }
      const scopes =
        provider === "google_drive"
          ? [GOOGLE_DRIVE_SCOPE, GOOGLE_GMAIL_SCOPE, GOOGLE_CALENDAR_SCOPE]
          : [];
      return {
        tokens,
        connectionId: "synthetic-connection",
        encryptedTokens: "synthetic-ciphertext",
        scopes,
      };
    }
  );
  mocks.catalog.updateIntegrationTokensIfUnchanged.mockImplementation(
    async (input: {
      workspaceId: string;
      userId: string;
      providerId: string;
      tokens: Record<string, unknown>;
    }) => {
      assertDb(expect, input.workspaceId);
      expect(input.userId).toBe(actors.get(input.workspaceId));
      stored.set(key(input.workspaceId, input.providerId), input.tokens);
      return true;
    }
  );
  mocks.catalog.hasIntegrationAccessToken.mockImplementation(
    async (org: string, provider: string) => {
      assertDb(expect, org);
      return Boolean(stored.get(key(org, provider))?.accessToken);
    }
  );
  mocks.catalog.getIntegrationUsage.mockImplementation(async (org: string) => {
    assertDb(expect, org);
    return 0;
  });
  mocks.catalog.recordIntegrationUsage.mockImplementation(
    async (org: string) => {
      assertDb(expect, org);
    }
  );
  mocks.catalog.appendAudit.mockImplementation(
    async (input: { workspaceId: string }) => {
      assertDb(expect, input.workspaceId);
    }
  );
  mocks.catalog.markConnectionError.mockImplementation(async (org: string) => {
    assertDb(expect, org);
  });
  mocks.catalog.listWorkspaceIntegrations.mockImplementation(
    async (org: string) => {
      assertDb(expect, org);
      return [];
    }
  );
  mocks.catalog.saveIntegrationConnection.mockImplementation(
    async (input: {
      workspaceId: string;
      providerId: string;
      tokens: Record<string, unknown>;
    }) => {
      assertDb(expect, input.workspaceId);
      stored.set(key(input.workspaceId, input.providerId), input.tokens);
    }
  );
  mocks.oauth.getStoredOAuthTokenBundle.mockImplementation(
    async (org: string) => {
      assertDb(expect, org);
      return null;
    }
  );
  mocks.oauth.getOAuthConnection.mockImplementation(async (org: string) => {
    assertDb(expect, org);
    return null;
  });
  mocks.oauth.getOAuthAccessToken.mockImplementation(async (org: string) => {
    assertDb(expect, org);
    return null;
  });
  mocks.oauth.updateOAuthTokensIfUnchanged.mockImplementation(
    async (input: { organizationId: string }) => {
      assertDb(expect, input.organizationId);
      return true;
    }
  );
  mocks.google.getGoogleDriveConnection.mockImplementation(
    async (org: string) => {
      assertDb(expect, org);
      return null;
    }
  );
  mocks.google.updateGoogleDriveConnectionIfUnchanged.mockImplementation(
    async (input: { organizationId: string }) => {
      assertDb(expect, input.organizationId);
      return true;
    }
  );
  mocks.google.deleteGoogleDriveConnectionIfUnchanged.mockImplementation(
    async (input: { organizationId: string }) => {
      assertDb(expect, input.organizationId);
      return true;
    }
  );
  mocks.n8nConnected.mockImplementation(async (org: string) => {
    assertDb(expect, org);
    return false;
  });
  mocks.n8nCredential.mockImplementation(async (org: string) => {
    assertDb(expect, org);
    return { baseUrl: "https://n8n.example.invalid", apiKey: "synthetic" };
  });
  mocks.n8nValidate.mockImplementation(async () => {
    expect(commanderActiveDb()).toBeNull();
    return { ok: true, workflowCount: 2 };
  });
  mocks.resolveCredential.mockImplementation(async (org: string) => {
    assertDb(expect, org);
    return { ok: true, token: `vercel-${org}` };
  });
  vi.stubEnv("GITHUB_CLIENT_ID", "synthetic-client");
  vi.stubEnv("GITHUB_CLIENT_SECRET", "synthetic-secret");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "synthetic-client");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "synthetic-secret");
  vi.stubEnv(
    "GOOGLE_DRIVE_REDIRECT_URI",
    "https://app.example.invalid/api/integrations/google-drive/callback"
  );
  vi.stubEnv("GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY", GOOGLE_KEY);
  vi.stubEnv("AUTH_SECRET", "synthetic-auth");
  vi.stubEnv("RYZE_CLIENT_ID", "synthetic-client");
  vi.stubEnv("SNAPCHAT_CLIENT_ID", "synthetic-client");
  vi.stubEnv("SNAPCHAT_CLIENT_SECRET", "synthetic-secret");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

for (const tenantMode of ["on", "off"]) {
  describe(`streamed connector callbacks with tenant enforcement ${tenantMode}`, () => {
    beforeEach(() => vi.stubEnv("TENANT_RLS_ENABLED", tenantMode));

    it("reads and meters concurrent workspaces after request completion without accepting a forged actor", async () => {
      stored.set(key(ORG_A, "slack"), { accessToken: "synthetic-slack-a" });
      stored.set(key(ORG_B, "slack"), { accessToken: "synthetic-slack-b" });
      const fetcher = fakeHttp(expect, (_url, init) =>
        response({
          channels: [{ name: new Headers(init.headers).get("authorization") }],
        })
      );
      const a = createConnectorTools(ORG_A, USER_A);
      const b = createConnectorTools(ORG_B, USER_B);
      const results = await endedRequest(expect, () =>
        Promise.all([
          execute(a.runConnectorRead, {
            providerId: "slack",
            operationId: "list_channels",
            organizationId: ORG_B,
            userId: USER_B,
          }),
          execute(b.runConnectorRead, {
            providerId: "slack",
            operationId: "list_channels",
          }),
        ])
      );
      expect(results).toEqual([
        expect.objectContaining({ ok: true }),
        expect.objectContaining({ ok: true }),
      ]);
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(
        new Headers(fetcher.mock.calls[0][1]?.headers).get("Authorization")
      ).toBe("Bearer synthetic-slack-a");
      expect(
        new Headers(fetcher.mock.calls[1][1]?.headers).get("Authorization")
      ).toBe("Bearer synthetic-slack-b");
      expect(
        mocks.catalog.appendAudit.mock.calls
          .map(([input]) => input.workspaceId)
          .sort()
      ).toEqual([ORG_A, ORG_B]);
      expect(
        seen.every(
          (context) => context.userId === actors.get(context.organizationId)
        )
      ).toBe(true);
      expect(new Set(seen.map((context) => context.phase)).size).toBe(
        seen.length
      );
    });

    it("persists a provider refusal in a later phase and does not audit verification", async () => {
      stored.set(key(ORG_A, "slack"), { accessToken: "synthetic-slack" });
      let readPhase = 0;
      mocks.catalog.getIntegrationTokens.mockImplementation(
        async (org: string) => {
          readPhase = assertDb(expect, org).phase;
          return { accessToken: "synthetic-slack" };
        }
      );
      mocks.catalog.markConnectionError.mockImplementation(
        async (org: string) => {
          expect(assertDb(expect, org).phase).toBeGreaterThan(readPhase);
        }
      );
      fakeHttp(expect, () => response({ error: "denied" }, 401));
      const result = await endedRequest(expect, () =>
        execute(createConnectorTools(ORG_A, USER_A).testConnectorConnection, {
          providerId: "slack",
        })
      );
      expect(result).toMatchObject({ ok: false, httpStatus: 401 });
      expect(mocks.catalog.markConnectionError).toHaveBeenCalledWith(
        ORG_A,
        "slack",
        "provider returned 401",
        USER_A,
        expect.objectContaining({
          connectionId: "synthetic-connection",
          encryptedTokens: "synthetic-ciphertext",
        })
      );
      expect(mocks.catalog.appendAudit).not.toHaveBeenCalled();
    });

    it("retains a rotated Ryze credential only after the token request finishes", async () => {
      stored.set(key(ORG_A, "ryze"), { accessToken: "synthetic-old-refresh" });
      fakeHttp(expect, () =>
        response({
          access_token: "synthetic-access",
          refresh_token: "synthetic-new-refresh",
        })
      );
      const result = await endedRequest(expect, () =>
        execute(createConnectorTools(ORG_A, USER_A).testConnectorConnection, {
          providerId: "ryze",
        })
      );
      expect(result).toMatchObject({ ok: true, state: "VERIFIED" });
      expect(stored.get(key(ORG_A, "ryze"))?.accessToken).toBe(
        "synthetic-new-refresh"
      );
      expect(JSON.stringify(result)).not.toContain("synthetic-new-refresh");
      expect(seen).toHaveLength(2);
    });

    it("renews Snapchat using separate credential/read/write phases and retries outside them", async () => {
      stored.set(key(ORG_A, "snapchat"), {
        accessToken: "synthetic-old|synthetic-refresh",
      });
      const fetcher = fakeHttp(expect, (url, init) => {
        if (url.includes("oauth2/access_token")) {
          return response({
            access_token: "synthetic-fresh",
            refresh_token: "synthetic-rotated",
          });
        }
        if (
          new Headers(init.headers).get("Authorization") ===
          "Bearer synthetic-old"
        ) {
          return response({}, 401);
        }
        return response({
          organizations: [
            { organization: { id: "test-org", name: "QA workspace" } },
          ],
        });
      });
      const result = await endedRequest(expect, () =>
        execute(createConnectorTools(ORG_A, USER_A).testConnectorConnection, {
          providerId: "snapchat",
        })
      );
      expect(result).toMatchObject({ ok: true, detail: { renewed: true } });
      expect(fetcher).toHaveBeenCalledTimes(3);
      expect(stored.get(key(ORG_A, "snapchat"))).toMatchObject({
        accessToken: "synthetic-fresh",
        refreshToken: "synthetic-rotated",
      });
      expect(seen).toHaveLength(3);
    });

    it("uses the winning GitHub refresh after a CAS conflict with the same authenticated actor", async () => {
      let reads = 0;
      mocks.oauth.getStoredOAuthTokenBundle.mockImplementation(
        async (org: string) => {
          assertDb(expect, org);
          return ++reads === 1
            ? {
                encryptedTokens: "enc-old",
                tokens: { accessToken: "old", refreshToken: "refresh" },
                tokenExpiresAt: new Date(0),
              }
            : {
                encryptedTokens: "enc-winner",
                tokens: { accessToken: "winner" },
                tokenExpiresAt: new Date(Date.now() + 3_600_000),
              };
        }
      );
      mocks.oauth.updateOAuthTokensIfUnchanged.mockImplementation(
        async (input) => {
          assertDb(expect, input.organizationId);
          expect(input.previousEncryptedTokens).toBe("enc-old");
          return false;
        }
      );
      fakeHttp(expect, () =>
        response({
          access_token: "loser",
          refresh_token: "rotated",
          expires_in: 3600,
        })
      );
      const token = await endedRequest(expect, () =>
        getFreshGitHubOAuthToken(
          ORG_A,
          integrationDbPhases({ organizationId: ORG_A, userId: USER_A })
        )
      );
      expect(token).toBe("winner");
      expect(seen).toHaveLength(3);
      expect(mocks.oauth.updateOAuthTokensIfUnchanged).toHaveBeenCalledTimes(1);
    });

    it("preserves Google's encrypted-token CAS and rereads the winning connection", async () => {
      const old = encryptedGoogle("old", 0);
      const winner = encryptedGoogle("winner", Date.now() + 3_600_000);
      let reads = 0;
      mocks.google.getGoogleDriveConnection.mockImplementation(
        async (org: string) => {
          assertDb(expect, org);
          return {
            connectionId: "connection-a",
            encryptedTokens: ++reads === 1 ? old : winner,
          };
        }
      );
      mocks.google.updateGoogleDriveConnectionIfUnchanged.mockImplementation(
        async (input) => {
          assertDb(expect, input.organizationId);
          expect(input).toMatchObject({
            connectionId: "connection-a",
            previousEncryptedTokens: old,
          });
          expect(input.encryptedTokens).not.toContain("loser");
          return false;
        }
      );
      fakeHttp(expect, () =>
        response({ access_token: "loser", expires_in: 3600 })
      );
      const token = await endedRequest(expect, () =>
        getGoogleDriveAccessToken(
          ORG_A,
          integrationDbPhases({ organizationId: ORG_A, userId: USER_A })
        )
      );
      expect(token).toBe("winner");
      expect(seen).toHaveLength(3);
      expect(
        mocks.google.deleteGoogleDriveConnectionIfUnchanged
      ).not.toHaveBeenCalled();
    });

    it("conditionally removes only the revoked Google connection in a later phase", async () => {
      mocks.google.getGoogleDriveConnection.mockImplementation(
        async (org: string) => {
          assertDb(expect, org);
          return {
            connectionId: "connection-a",
            encryptedTokens: encryptedGoogle("old", 0),
          };
        }
      );
      fakeHttp(expect, () => response({ error: "invalid_grant" }, 400));
      const token = await endedRequest(expect, () =>
        getGoogleDriveAccessToken(
          ORG_A,
          integrationDbPhases({ organizationId: ORG_A, userId: USER_A })
        )
      );
      expect(token).toBeNull();
      expect(
        mocks.google.deleteGoogleDriveConnectionIfUnchanged
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: ORG_A,
          userId: USER_A,
          connectionId: "connection-a",
          previousEncryptedTokens: expect.any(String),
        })
      );
      expect(seen).toHaveLength(2);
    });

    it.each([
      "gmail",
      "drive",
      "calendar",
      "github",
      "google_ads",
      "vercel",
      "n8n",
      "x",
      "n8n_workflows",
      "instagram",
      "facebook",
      "linkedin",
      "snapchat",
      "telegram_ads",
      "telegram_bot",
      "email_routing",
      "integration_catalog",
      "integration_readiness",
    ])(
      "propagates the trusted actor through the %s tool family",
      async (family) => {
        stored.set(key(ORG_A, "google_drive"), {
          accessToken: "synthetic-google",
        });
        stored.set(key(ORG_A, "github"), { accessToken: "synthetic-github" });
        stored.set(key(ORG_A, "ryze"), {
          accessToken: "synthetic-ryze-refresh",
        });
        stored.set(key(ORG_A, "instagram"), {
          accessToken: "synthetic-instagram",
          igUserId: "qa-ig",
        });
        stored.set(key(ORG_A, "meta"), {
          accessToken: "synthetic-facebook",
          pageId: "qa-page",
        });
        for (const provider of [
          "linkedin",
          "snapchat",
          "telegram_ads",
          "telegram_bot",
          "improvmx",
        ]) {
          stored.set(key(ORG_A, provider), {
            accessToken:
              provider === "telegram_bot"
                ? "123456:synthetic_bot_credential"
                : `synthetic-${provider}`,
          });
        }
        mocks.oauth.getStoredOAuthTokenBundle.mockImplementation(
          async (org: string, provider: string) => {
            assertDb(expect, org);
            return provider === "x"
              ? { tokens: { accessToken: "synthetic-x" }, tokenExpiresAt: null }
              : null;
          }
        );
        fakeHttp(expect, (url) => {
          const { hostname, pathname } = new URL(url);
          if (hostname === "connector.get-ryze.ai" && pathname === "/token") {
            return response({ access_token: "synthetic-ryze-access" });
          }
          if (hostname === "connector.get-ryze.ai" && pathname === "/mcp") {
            return response({
              result: {
                content: [
                  { type: "text", text: JSON.stringify({ resourceNames: [] }) },
                ],
              },
            });
          }
          if (hostname === "gmail.googleapis.com") {
            return response({ emailAddress: "qa@example.invalid" });
          }
          if (
            hostname === "www.googleapis.com" &&
            pathname.startsWith("/drive/v3/")
          ) {
            return response({ files: [] });
          }
          if (
            hostname === "www.googleapis.com" &&
            pathname.startsWith("/calendar/v3/")
          ) {
            return response({ items: [] });
          }
          if (hostname === "api.github.com") {
            return response([]);
          }
          if (hostname === "api.vercel.com") {
            return response({ projects: [] });
          }
          if (hostname === "api.x.com") {
            return response({ data: { id: "qa-x", username: "qa" } });
          }
          if (hostname === "n8n.example.invalid") {
            return response({ data: [] });
          }
          if (hostname === "graph.facebook.com") {
            return response({ id: "qa-profile", name: "QA", data: [] });
          }
          if (hostname === "api.linkedin.com") {
            return response({ sub: "qa-linkedin", name: "QA" });
          }
          if (
            hostname === "adsapi.snapchat.com" &&
            pathname.endsWith("/me/organizations")
          ) {
            return response({
              organizations: [
                { organization: { id: "qa-snapchat", name: "QA" } },
              ],
            });
          }
          if (hostname === "adsapi.snapchat.com") {
            return response({ adaccounts: [] });
          }
          if (hostname === "promoteapi.telegram.org") {
            return response({ ok: true, result: { title: "QA ads", ads: [] } });
          }
          if (hostname === "api.telegram.org") {
            return response({
              ok: true,
              result: { id: "qa-bot", username: "qa_bot" },
            });
          }
          if (hostname === "api.improvmx.com") {
            return response({ domains: [] });
          }
          throw new Error("unexpected synthetic URL");
        });
        const connector = createConnectorTools(ORG_A, USER_A);
        const selected: Record<string, [unknown, unknown]> = {
          gmail: [createGmailTools(ORG_A, USER_A).getGmailAccount, {}],
          drive: [
            createGoogleDriveTools(ORG_A, USER_A).listGoogleDriveFiles,
            {},
          ],
          calendar: [
            createCalendarTools(ORG_A, USER_A).listCalendarEvents,
            { from: "2026-12-08T00:00:00Z", to: "2026-12-09T00:00:00Z" },
          ],
          github: [
            createGitHubTools(ORG_A, { userId: USER_A }).listGitHubRepos,
            {},
          ],
          google_ads: [
            createGoogleAdsTools(ORG_A, USER_A).listGoogleAdsCustomers,
            {},
          ],
          vercel: [connector.listVercelProjects, {}],
          n8n: [connector.testConnectorConnection, { providerId: "n8n" }],
          x: [createXTools(ORG_A, USER_A).readXProfile, {}],
          n8n_workflows: [createN8nTools(ORG_A, USER_A).listN8nWorkflows, {}],
          instagram: [
            createInstagramTools(ORG_A, USER_A).readInstagramProfile,
            {},
          ],
          facebook: [createFacebookTools(ORG_A, USER_A).readFacebookPage, {}],
          linkedin: [
            createLinkedInTools(ORG_A, USER_A).readLinkedInProfile,
            {},
          ],
          snapchat: [
            createSnapchatTools(ORG_A, USER_A).readSnapchatOverview,
            {},
          ],
          telegram_ads: [
            createTelegramAdsTools(ORG_A, USER_A).readTelegramAdsAccount,
            {},
          ],
          telegram_bot: [
            createTelegramBotTools(ORG_A, USER_A).readTelegramBot,
            {},
          ],
          email_routing: [
            createEmailRoutingTools(ORG_A, USER_A).listEmailDomains,
            {},
          ],
          integration_catalog: [
            createIntegrationSetupTools(ORG_A, USER_A).listIntegrationCatalog,
            {},
          ],
          integration_readiness: [
            createIntegrationSetupTools(ORG_A, USER_A).verifyIntegration,
            { providerId: "instagram" },
          ],
        };
        const [tool, input] = selected[family];
        const result = await endedRequest(expect, () => execute(tool, input));
        expect(result).not.toHaveProperty("error");
        expect(seen.length).toBeGreaterThan(0);
        expect(
          seen.every(
            (context) =>
              context.organizationId === ORG_A && context.userId === USER_A
          )
        ).toBe(true);
      }
    );

    it.each([
      "instagram",
      "facebook",
      "linkedin",
      "snapchat",
      "telegram_ads",
      "telegram_bot",
      "improvmx",
    ])(
      "retains %s provider errors in a fresh authenticated phase",
      async (family) => {
        const provider = family === "facebook" ? "meta" : family;
        stored.set(key(ORG_A, provider), {
          accessToken:
            provider === "telegram_bot"
              ? "123456:synthetic_rejected_credential"
              : "synthetic-rejected",
          igUserId: "qa-ig",
          pageId: "qa-page",
        });
        const selected: Record<string, unknown> = {
          instagram: createInstagramTools(ORG_A, USER_A).readInstagramProfile,
          facebook: createFacebookTools(ORG_A, USER_A).readFacebookPage,
          linkedin: createLinkedInTools(ORG_A, USER_A).readLinkedInProfile,
          snapchat: createSnapchatTools(ORG_A, USER_A).readSnapchatOverview,
          telegram_ads: createTelegramAdsTools(ORG_A, USER_A)
            .readTelegramAdsAccount,
          telegram_bot: createTelegramBotTools(ORG_A, USER_A).readTelegramBot,
          improvmx: createEmailRoutingTools(ORG_A, USER_A).listEmailDomains,
        };
        fakeHttp(expect, () =>
          response({ error: { message: "synthetic denial" } }, 401)
        );
        const result = await endedRequest(expect, () =>
          execute(selected[family])
        );
        expect(result).toHaveProperty("error");
        expect(mocks.catalog.markConnectionError).toHaveBeenCalledWith(
          ORG_A,
          provider,
          expect.any(String),
          USER_A,
          expect.objectContaining({
            connectionId: "synthetic-connection",
            encryptedTokens: "synthetic-ciphertext",
          })
        );
        expect(seen).toHaveLength(2);
      }
    );

    it("refreshes X outside the database and rereads the winner after a conditional update loses", async () => {
      vi.stubEnv("X_CLIENT_ID", "synthetic-client");
      vi.stubEnv("X_CLIENT_SECRET", "synthetic-secret");
      let reads = 0;
      mocks.oauth.getStoredOAuthTokenBundle.mockImplementation(
        async (org: string, provider: string) => {
          assertDb(expect, org);
          expect(provider).toBe("x");
          return ++reads === 1
            ? {
                encryptedTokens: "x-old",
                tokens: { accessToken: "old", refreshToken: "refresh" },
                tokenExpiresAt: new Date(0),
              }
            : {
                encryptedTokens: "x-winner",
                tokens: { accessToken: "winner" },
                tokenExpiresAt: new Date(Date.now() + 3_600_000),
              };
        }
      );
      mocks.oauth.updateOAuthTokensIfUnchanged.mockImplementation(
        async (input) => {
          assertDb(expect, input.organizationId);
          expect(input.previousEncryptedTokens).toBe("x-old");
          return false;
        }
      );
      const fetcher = fakeHttp(expect, (url, init) => {
        if (url.includes("oauth2/token")) {
          return response({
            access_token: "loser",
            refresh_token: "rotated",
            expires_in: 3600,
            token_type: "bearer",
          });
        }
        expect(new Headers(init.headers).get("Authorization")).toBe(
          "Bearer winner"
        );
        return response({ data: { id: "qa-x" } });
      });
      const result = await endedRequest(expect, () =>
        execute(createXTools(ORG_A, USER_A).readXProfile)
      );
      expect(result).toMatchObject({ id: "qa-x" });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(seen).toHaveLength(3);
    });

    it("keeps a catalog refresh and later stored connection reads in separate phases", async () => {
      let encryptedTokens = encryptGoogleDriveTokens(
        JSON.stringify({
          accessToken: "synthetic-old",
          refreshToken: "synthetic-refresh",
          expiresAt: 0,
          scope: "https://www.googleapis.com/auth/drive.readonly",
        }),
        GOOGLE_KEY
      );
      mocks.google.getGoogleDriveConnection.mockImplementation(
        async (org: string) => {
          assertDb(expect, org);
          return { connectionId: "qa-google", encryptedTokens };
        }
      );
      mocks.google.updateGoogleDriveConnectionIfUnchanged.mockImplementation(
        async (input: {
          organizationId: string;
          userId: string;
          connectionId: string;
          previousEncryptedTokens: string;
          encryptedTokens: string;
        }) => {
          assertDb(expect, ORG_A);
          expect(input).toMatchObject({
            organizationId: ORG_A,
            userId: USER_A,
            connectionId: "qa-google",
            previousEncryptedTokens: encryptedTokens,
          });
          encryptedTokens = input.encryptedTokens;
          return true;
        }
      );
      fakeHttp(expect, () =>
        response({ access_token: "synthetic-new", expires_in: 3600 })
      );
      mocks.catalog.listWorkspaceIntegrations.mockImplementation(
        async (org: string) => {
          assertDb(expect, org);
          return [{ providerId: "vercel", status: "connected" }];
        }
      );
      stored.set(key(ORG_A, "vercel"), { accessToken: "synthetic-vercel" });
      const result = (await endedRequest(expect, () =>
        execute(
          createIntegrationSetupTools(ORG_A, USER_A).listIntegrationCatalog
        )
      )) as { integrations: Array<{ id: string; connected: boolean }> };
      expect(
        result.integrations.find((row) => row.id === "google_drive")?.connected
      ).toBe(true);
      expect(
        result.integrations.find((row) => row.id === "vercel")?.connected
      ).toBe(true);
      expect(
        mocks.google.updateGoogleDriveConnectionIfUnchanged
      ).toHaveBeenCalledTimes(1);
    });

    it("resolves a GitHub commit proof using the callback actor after the request transaction ends", async () => {
      stored.set(key(ORG_A, "github"), { accessToken: "synthetic-github" });
      fakeHttp(expect, () =>
        response({ commit: { committer: { date: "2026-12-08T00:00:00Z" } } })
      );
      const proof = await endedRequest(expect, () =>
        githubCommitExists(ORG_A, "qa", "repo", "a".repeat(40), USER_A)
      );
      expect(proof).toEqual({ exists: true, date: "2026-12-08T00:00:00Z" });
      expect(seen.length).toBeGreaterThan(0);
      expect(
        seen.every(
          (context) =>
            context.userId === USER_A && context.organizationId === ORG_A
        )
      ).toBe(true);
    });

    it("does not contact a provider when the credential phase fails to commit", async () => {
      stored.set(key(ORG_A, "slack"), { accessToken: "synthetic-slack" });
      const fetcher = fakeHttp(expect, () => response({ channels: [] }));
      failCommit = 1;
      await expect(
        endedRequest(expect, () =>
          execute(createConnectorTools(ORG_A, USER_A).runConnectorRead, {
            providerId: "slack",
            operationId: "list_channels",
          })
        )
      ).rejects.toThrow("synthetic_commit_failed");
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("does not report verification if retaining the replacement token cannot commit", async () => {
      stored.set(key(ORG_A, "ryze"), { accessToken: "synthetic-old-refresh" });
      fakeHttp(expect, () =>
        response({
          access_token: "synthetic-access",
          refresh_token: "synthetic-new-refresh",
        })
      );
      failCommit = 2;
      const result = await endedRequest(expect, () =>
        execute(createConnectorTools(ORG_A, USER_A).testConnectorConnection, {
          providerId: "ryze",
        })
      );
      expect(result).toMatchObject({
        ok: false,
        code: "provider_error",
        error: "could not retain the refreshed credential",
      });
    });
  });
}
