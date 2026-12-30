import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { ExpectStatic } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireTestFixture } from "./require-test-fixture";

const m = vi.hoisted(() => ({
  transaction: vi.fn(),
  poolEnd: vi.fn(),
  workspace: vi.fn(),
  audit: vi.fn(),
  requireRole: vi.fn(),
  googleRead: vi.fn(),
  googleUpdate: vi.fn(),
  googleDelete: vi.fn(),
  n8n: vi.fn(),
  catalog: vi.fn(),
  oauth: vi.fn(),
}));
vi.mock("@/lib/db/pool-lifecycle", () => ({
  attachPostgresPool: () => ({ end: m.poolEnd }),
  poolLifecycleOptions: () => ({}),
}));
vi.mock("@/lib/db/date-params", () => ({
  drizzleDateSafe: () => ({ transaction: m.transaction }),
}));
vi.mock("@/lib/db/queries", () => ({
  db: { transaction: m.transaction },
  appendAgentMessage: m.audit,
  getAgentHistory: vi.fn(),
  getWorkspaceBilling: vi.fn(),
  finishMediaJob: vi.fn(),
  reserveGatewayImage: vi.fn(),
  getGoogleDriveConnection: m.googleRead,
  updateGoogleDriveConnectionIfUnchanged: m.googleUpdate,
  deleteGoogleDriveConnectionIfUnchanged: m.googleDelete,
  saveGoogleDriveConnection: vi.fn(),
}));
vi.mock("@/lib/integrations/personal-store", () => ({
  getPersonalIntegrationConnection: async (actor: {
    organizationId: string;
    userId: string;
  }) => {
    const row = await m.googleRead(actor.organizationId);
    return row ? { ...row, source: "oauth" } : null;
  },
  replacePersonalIntegrationTokens: ({
    actor,
    ...input
  }: {
    actor: { organizationId: string; userId: string };
  }) =>
    m.googleUpdate({
      ...input,
      organizationId: actor.organizationId,
      userId: actor.userId,
    }),
  revokePersonalIntegrationConnection: (
    actor: { organizationId: string; userId: string },
    _provider: string,
    connectionId: string
  ) =>
    m.googleDelete({
      organizationId: actor.organizationId,
      userId: actor.userId,
      connectionId,
    }),
}));
vi.mock("@/lib/integrations/tiktok/store", () => ({
  getTiktokConnectionView: async () => ({ connected: false }),
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: m.workspace }));
vi.mock("@/lib/auth/platform-role", () => ({
  requirePlatformRole: m.requireRole,
}));
vi.mock("@/lib/blog/store", () => ({ publishPost: vi.fn() }));
vi.mock("@/lib/agents/command-center", () => ({ createTask: vi.fn() }));
vi.mock("@/lib/agents/emergency", () => ({
  EMERGENCY_STOP: "EMERGENCY_STOP",
  EMERGENCY_RESUME: "EMERGENCY_RESUME",
  isEmergencyStopped: vi.fn(),
  recordEmergency: vi.fn(),
}));
vi.mock("@/lib/evolution/project", () => ({ ensureEvolutionProject: vi.fn() }));
vi.mock("@/lib/media/gateway-image", () => ({ generateStoredImage: vi.fn() }));
vi.mock("@/lib/integrations/n8n/store", () => ({ isN8nConnected: m.n8n }));
vi.mock("@/lib/integrations/catalog", () => ({
  listWorkspaceIntegrations: m.catalog,
  getIntegrationTokens: vi.fn(),
  hasIntegrationAccessToken: vi.fn(),
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getOAuthConnection: m.oauth,
}));

// Keep the real HTTP route, commands, live-status, Google refresh, tenant phase
// and async-context lifecycle. Only the database driver, persistence and HTTP
// are simulated; the separate PostgreSQL suite proves actual SQL durability.
import { POST } from "@/app/api/agent/commands/route";
import { closeTenantClient } from "@/lib/db/tenant-client";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";
import { encryptGoogleDriveTokens } from "@/lib/integrations/google-drive/crypto";
import { GOOGLE_DRIVE_SCOPE } from "@/lib/integrations/google-drive/token-response";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const KEY = Buffer.alloc(32, 7).toString("base64");
const dialect = new PgDialect();
interface Handle {
  id: number;
  organizationId?: string;
  userId?: string;
  execute: (query: SQL) => Promise<unknown[]>;
}
let nextId = 0;
let failCommit = 0;
let open: Set<number>;
let committed: Set<number>;
let connection: { connectionId: string; encryptedTokens: string };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function assertDb(expect: ExpectStatic, org: string): Handle {
  const handle = commanderActiveDb() as Handle | null;
  expect(org).toBe(ORG);
  expect(handle).not.toBeNull();
  expect(open.has(requireTestFixture(handle).id)).toBe(true);
  if (process.env.TENANT_RLS_ENABLED === "on") {
    expect(handle).toMatchObject({ organizationId: ORG, userId: USER });
  }
  return requireTestFixture(handle);
}
function request() {
  return new Request("https://example.test/api/agent/commands", {
    method: "POST",
    body: JSON.stringify({
      command: "حالة التكاملات",
      organizationId: OTHER_ORG,
      userId: "untrusted",
      role: "owner",
    }),
  });
}
function refreshResponse() {
  return Response.json({
    access_token: "synthetic-refreshed",
    expires_in: 3600,
  });
}

beforeEach(({ expect }) => {
  vi.resetAllMocks();
  nextId = 0;
  failCommit = 0;
  open = new Set();
  committed = new Set();
  vi.stubEnv("VERCEL_ENV", "development");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("DATABASE_URL", "postgresql://synthetic_main@localhost/test");
  vi.stubEnv("POSTGRES_URL", "");
  vi.stubEnv(
    "DATABASE_URL_TENANT",
    "postgresql://synthetic_runtime@localhost/test"
  );
  vi.stubEnv("AUTH_SECRET", "synthetic-native-integration-secret");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "synthetic-client");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "synthetic-client-secret");
  vi.stubEnv(
    "GOOGLE_DRIVE_REDIRECT_URI",
    "https://example.test/api/integrations/google-drive/callback"
  );
  vi.stubEnv("GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY", KEY);
  connection = {
    connectionId: "synthetic-connection",
    encryptedTokens: encryptGoogleDriveTokens(
      JSON.stringify({
        accessToken: "synthetic-expired",
        refreshToken: "synthetic-refresh",
        expiresAt: 0,
        scope: GOOGLE_DRIVE_SCOPE,
      }),
      KEY
    ),
  };
  m.transaction.mockImplementation(
    async (work: (handle: Handle) => Promise<unknown>) => {
      expect(commanderActiveDb()).toBeNull();
      const handle: Handle = {
        id: ++nextId,
        execute: async (query) => {
          const { sql, params } = dialect.sqlToQuery(query);
          if (
            sql.includes("set_config") &&
            params[0] === "app.organization_id"
          ) {
            handle.organizationId = String(params[1]);
          }
          if (sql.includes("set_config") && params[0] === "app.user_id") {
            handle.userId = String(params[1]);
          }
          return [
            {
              current: handle.organizationId,
              rolsuper: false,
              rolbypassrls: false,
            },
          ];
        },
      };
      open.add(handle.id);
      try {
        const result = await work(handle);
        await Promise.resolve(); // Callback completion precedes driver COMMIT.
        if (handle.id === failCommit) {
          throw new Error("synthetic_commit_failed");
        }
        committed.add(handle.id);
        return result;
      } finally {
        open.delete(handle.id);
      }
    }
  );
  m.workspace.mockResolvedValue({
    organizationId: ORG,
    user: { id: USER, type: "regular" },
    role: "member",
  });
  m.audit.mockImplementation(
    async (input: { organizationId: string; userId: string }) => {
      assertDb(expect, input.organizationId);
      expect(input.userId).toBe(USER);
    }
  );
  m.googleRead.mockImplementation(async (org: string) => {
    assertDb(expect, org);
    return connection;
  });
  m.googleUpdate.mockImplementation(
    async (input: {
      organizationId: string;
      userId: string;
      providerId: string;
      connectionId: string;
      previousEncryptedTokens: string;
      encryptedTokens: string;
    }) => {
      assertDb(expect, input.organizationId);
      if (
        input.userId !== USER ||
        input.providerId !== "google_drive" ||
        input.connectionId !== connection.connectionId ||
        input.previousEncryptedTokens !== connection.encryptedTokens
      ) {
        return false;
      }
      connection = { ...connection, encryptedTokens: input.encryptedTokens };
      return true;
    }
  );
  m.n8n.mockImplementation(async (org: string) => {
    assertDb(expect, org);
    return false;
  });
  m.catalog.mockImplementation(async (org: string) => {
    assertDb(expect, org);
    return [];
  });
  m.oauth.mockImplementation(async (org: string) => {
    assertDb(expect, org);
    return null;
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(async () => {
  await closeTenantClient();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(["on", "off"])(
  "native integration status with tenant flag %s",
  (flag) => {
    beforeEach(() => vi.stubEnv("TENANT_RLS_ENABLED", flag));

    it("commits delayed credential reads before Google refresh and scopes refresh persistence separately", async () => {
      const readEntered = deferred();
      const releaseRead = deferred();
      const providerEntered = deferred();
      const releaseProvider = deferred();
      let readHandle = 0;
      let providerState:
        | { active: unknown; open: number; readCommitted: boolean }
        | undefined;
      m.googleRead.mockImplementationOnce(async (org: string) => {
        const handle = assertDb(expect, org);
        readHandle = handle.id;
        readEntered.resolve();
        await releaseRead.promise;
        expect(commanderActiveDb()).toBe(handle);
        return connection;
      });
      const fetcher = vi.fn(async (url: string) => {
        expect(url).toBe("https://oauth2.googleapis.com/token");
        providerState = {
          active: commanderActiveDb(),
          open: open.size,
          readCommitted: committed.has(readHandle),
        };
        providerEntered.resolve();
        await releaseProvider.promise;
        return refreshResponse();
      });
      vi.stubGlobal("fetch", fetcher);
      const pending = POST(request());
      let response: Response | undefined;
      try {
        await Promise.race([
          readEntered.promise,
          pending.then(() => {
            throw new Error("status returned before credential read");
          }),
        ]);
        expect(fetcher).not.toHaveBeenCalled();
        expect(committed.has(readHandle)).toBe(false);
        releaseRead.resolve();
        await Promise.race([
          providerEntered.promise,
          pending.then(() => {
            throw new Error("status returned before token refresh");
          }),
        ]);
        expect(providerState).toEqual({
          active: null,
          open: 0,
          readCommitted: true,
        });
        expect(m.audit).not.toHaveBeenCalled();
      } finally {
        releaseRead.resolve();
        releaseProvider.resolve();
        response = await pending;
      }
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        command: "integrations.status",
        ok: true,
        message: "مربوط وشغّال: google_drive. محتاج إعادة ربط: لا شيء.",
        data: { connected: ["google_drive"], needsReconnect: [] },
      });
      expect(m.googleUpdate).toHaveBeenCalledOnce();
      expect(m.audit).toHaveBeenCalledTimes(2);
      expect(m.requireRole).not.toHaveBeenCalled();
    });

    it("does not read credentials or refresh when preparation COMMIT fails", async () => {
      failCommit = 1;
      const fetcher = vi.fn(async () => refreshResponse());
      vi.stubGlobal("fetch", fetcher);
      await expect(POST(request())).rejects.toThrow("synthetic_commit_failed");
      expect(m.googleRead).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("refuses an ambient transaction before credentials or provider work", async () => {
      const fetcher = vi.fn(async () => refreshResponse());
      vi.stubGlobal("fetch", fetcher);
      await expect(
        runWithCommanderDb({ existing: true }, () => POST(request()))
      ).rejects.toThrow("tenant_phase_requires_unscoped_call");
      expect(m.googleRead).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("preserves reconnect output on a failed Google refresh", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error("synthetic_provider_failure");
        })
      );
      const response = await POST(request());
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        command: "integrations.status",
        ok: true,
        message: "مربوط وشغّال: لا شيء. محتاج إعادة ربط: google_drive.",
        data: { connected: [], needsReconnect: ["google_drive"] },
      });
      expect(m.googleUpdate).not.toHaveBeenCalled();
      expect(m.audit).toHaveBeenCalledTimes(2);
    });

    it("preserves handler failure and later scoped audit if status assembly fails", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => refreshResponse())
      );
      m.oauth.mockRejectedValueOnce(new Error("synthetic_status_failure"));
      const response = await POST(request());
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({
        command: "integrations.status",
        ok: false,
        error: "handler_failed",
        message: "الأمر اتنفّذ وفشل: synthetic_status_failure",
      });
      expect(m.audit).toHaveBeenCalledTimes(2);
      expect(open.size).toBe(0);
    });

    it("keeps unauthenticated requests outside every DB and provider phase", async () => {
      m.workspace.mockResolvedValue(null);
      const fetcher = vi.fn();
      vi.stubGlobal("fetch", fetcher);
      const response = await POST(request());
      expect(response.status).toBe(flag === "on" ? 401 : 403);
      expect(m.transaction).not.toHaveBeenCalled();
      expect(m.googleRead).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
    });
  }
);
