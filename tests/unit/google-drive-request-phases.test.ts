import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as callback } from "@/app/api/integrations/google-drive/callback/route";
import { DELETE as disconnect } from "@/app/api/integrations/google-drive/route";
import { GET as status } from "@/app/api/integrations/status/route";
import type { TenantContext } from "@/lib/db/tenant";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";
import { encryptGoogleDriveTokens } from "@/lib/integrations/google-drive/crypto";
import {
  createGoogleDriveOAuthState,
  GOOGLE_DRIVE_STATE_COOKIE,
  GOOGLE_DRIVE_VERIFIER_COOKIE,
} from "@/lib/integrations/google-drive/oauth-state";
import {
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
} from "@/lib/integrations/google-drive/token-response";

const actor = {
  organizationId: "11111111-1111-4111-8111-111111111111",
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const otherOrg = "22222222-2222-4222-8222-222222222222";
const origin = "https://workspace.example.invalid";
const redirect = `${origin}/api/integrations/google-drive/callback`;
const key = Buffer.alloc(32, 7).toString("base64");
const connection = {
  providerId: "google_drive",
  connectionId: "old-connection",
  source: "oauth" as const,
  encryptedTokens: encryptGoogleDriveTokens(
    JSON.stringify({
      accessToken: "synthetic-expired",
      refreshToken: "synthetic-refresh",
      expiresAt: 0,
      scope: GOOGLE_DRIVE_SCOPE,
    }),
    key
  ),
  scopes: [GOOGLE_DRIVE_SCOPE],
  expiresAt: new Date(0),
};
const session = {
  organizationId: actor.organizationId,
  user: { id: actor.userId, type: "regular" },
};

vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: async (role: string) =>
    role === "admin" || role === "member" ? session : null,
  getWorkspaceContext: async () => session,
}));
vi.mock("@/lib/db/write-incident", () => ({
  reportReadOnlyWrite: async () => false,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: (context: TenantContext, work: () => Promise<unknown>) =>
    runWithCommanderDb(context, work),
}));

// Check every personal-connection query after the route returns, including
// failed status reads whose exceptions would otherwise be caught and hidden.
const recordQuery = vi.fn((org: string) => ({
  org,
  scope: commanderActiveDb(),
}));
const events: string[] = [];
const personal = vi.hoisted(() => ({
  savePersonalIntegrationConnection: vi.fn(),
  getPersonalIntegrationConnection: vi.fn(),
  replacePersonalIntegrationTokens: vi.fn(),
  revokePersonalIntegrationConnection: vi.fn(),
}));
vi.mock("@/lib/integrations/personal-store", () => personal);
vi.mock("@/lib/db/queries", () => ({
  db: {},
}));
vi.mock("@/lib/integrations/catalog", () => ({
  listWorkspaceIntegrations: async (org: string) => {
    recordQuery(org);
    return [];
  },
  getIntegrationTokenBundle: async () => null,
  hasIntegrationAccessToken: async () => false,
}));
vi.mock("@/lib/integrations/n8n/store", () => ({
  isN8nConnected: async (org: string) => {
    recordQuery(org);
    return false;
  },
}));
vi.mock("@/lib/integrations/tiktok/store", () => ({
  getTiktokConnectionView: async () => ({ connected: false }),
  getTiktokAccess: async () => null,
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getOAuthConnection: async (org: string) => {
    recordQuery(org);
    return null;
  },
}));

let returnedScope = GOOGLE_DRIVE_SCOPE;
let storedConnection: typeof connection | null = connection;

beforeEach(({ expect }) => {
  returnedScope = GOOGLE_DRIVE_SCOPE;
  vi.clearAllMocks();
  storedConnection = connection;
  personal.savePersonalIntegrationConnection.mockImplementation(
    async (input) => {
      recordQuery(input.actor.organizationId);
      events.push("save");
    }
  );
  personal.getPersonalIntegrationConnection.mockImplementation(
    async (connector) => {
      recordQuery(connector.organizationId);
      events.push("read");
      return storedConnection;
    }
  );
  personal.replacePersonalIntegrationTokens.mockImplementation(
    async (input) => {
      recordQuery(input.actor.organizationId);
      events.push("update");
      storedConnection = {
        ...connection,
        encryptedTokens: input.encryptedTokens,
        scopes: [input.scopes],
        expiresAt: input.expiresAt,
      };
      return true;
    }
  );
  personal.revokePersonalIntegrationConnection.mockImplementation(
    async (connector) => {
      recordQuery(connector.organizationId);
      events.push("delete");
      storedConnection = null;
      return true;
    }
  );
  events.length = 0;
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "synthetic-client");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "synthetic-secret");
  vi.stubEnv("GOOGLE_DRIVE_REDIRECT_URI", redirect);
  vi.stubEnv("GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY", key);
  vi.stubEnv("AUTH_SECRET", "synthetic-auth");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect
      .soft(commanderActiveDb(), "Google HTTP outside a DB phase")
      .toBeNull();
    expect.soft(init.redirect).toBe("error");
    const form = init.body as URLSearchParams;
    if (url === "https://oauth2.googleapis.com/revoke") {
      expect.soft(form.get("token")).toBe("synthetic-refresh");
      events.push("revoke");
      return new Response(null, { status: 200 });
    }
    expect.soft(url).toBe("https://oauth2.googleapis.com/token");
    events.push(form.get("grant_type") ?? "unknown");
    return Response.json({
      access_token: "synthetic-new",
      refresh_token: "synthetic-refresh",
      expires_in: 3600,
      scope: returnedScope,
    });
  });
});

afterEach(({ expect }) => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const result of recordQuery.mock.results) {
    expect(result.value).toEqual({ org: actor.organizationId, scope: actor });
  }
});

async function requestFor(organizationId: string, userId: string) {
  const { nonce, cookie } = await createGoogleDriveOAuthState(
    organizationId,
    userId,
    "synthetic-auth",
    "workspace-read"
  );
  return new Request(
    `${redirect}?code=synthetic&state=${nonce}&organizationId=${otherOrg}`,
    {
      headers: {
        cookie: `${GOOGLE_DRIVE_STATE_COOKIE}=${cookie}; ${GOOGLE_DRIVE_VERIFIER_COOKIE}=synthetic`,
      },
    }
  );
}

it("exchanges the code before saving the grant under the signed-in member", async () => {
  const response = await callback(
    await requestFor(actor.organizationId, actor.userId)
  );
  expect(response.headers.get("location")).toContain("googleDrive=connected");
  expect(events).toEqual(["authorization_code", "save"]);
  expect(personal.savePersonalIntegrationConnection).toHaveBeenCalledWith(
    expect.objectContaining({
      actor: expect.objectContaining(actor),
      providerId: "google_drive",
      source: "oauth",
    })
  );
});

it.each([
  [otherOrg, actor.userId],
  [actor.organizationId, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"],
])(
  "rejects signed state for a different workspace or user (%s, %s) before exchange",
  async (org, user) => {
    const response = await callback(await requestFor(org, user));
    expect(response.headers.get("location")).toContain("stage=state_binding");
    expect(events).toEqual([]);
    expect(recordQuery).not.toHaveBeenCalled();
  }
);

it("refreshes an expired grant between scoped status reads and the conditional write", async () => {
  const response = await status();
  expect(await response.json()).toMatchObject({
    connected: ["google_drive"],
    needsReconnect: [],
  });
  expect(events).toEqual(["read", "refresh_token", "update", "read"]);
  expect(personal.replacePersonalIntegrationTokens).toHaveBeenCalledWith(
    expect.objectContaining({
      actor: expect.objectContaining(actor),
      providerId: "google_drive",
      connectionId: connection.connectionId,
      previousEncryptedTokens: connection.encryptedTokens,
    })
  );
});

it("revokes outside the read phase and conditionally deletes the same personal connection", async () => {
  const response = await disconnect();
  expect(await response.json()).toEqual({ revoked: true, disconnected: true });
  expect(events).toEqual(["read", "revoke", "delete"]);
  expect(personal.revokePersonalIntegrationConnection).toHaveBeenCalledWith(
    expect.objectContaining(actor),
    "google_drive",
    connection.connectionId
  );
});

it("does not save broader permissions than the authenticated choice", async () => {
  returnedScope = `${GOOGLE_DRIVE_SCOPE} ${GOOGLE_GMAIL_SEND_SCOPE}`;
  const response = await callback(
    await requestFor(actor.organizationId, actor.userId)
  );
  expect(response.headers.get("location")).toContain("googleDrive=error");
  expect(events).toEqual(["authorization_code"]);
  expect(personal.savePersonalIntegrationConnection).not.toHaveBeenCalled();
});

it("rejects an ambiguous callback before exchanging its code", async () => {
  const request = await requestFor(actor.organizationId, actor.userId);
  const response = await callback(
    new Request(`${request.url}&code=other`, { headers: request.headers })
  );
  expect(response.headers.get("location")).toContain("stage=state_binding");
  expect(events).toEqual([]);
});

it("never replaces a restricted grant with a broader refresh", async () => {
  returnedScope = `${GOOGLE_DRIVE_SCOPE} ${GOOGLE_GMAIL_SEND_SCOPE}`;
  const response = await status();
  // A refresh that reports a scope outside the stored grant is refused and
  // the restricted grant is left untouched.
  expect(events).toEqual(["read", "refresh_token", "read"]);
  expect(personal.replacePersonalIntegrationTokens).not.toHaveBeenCalled();
  expect(await response.json()).toMatchObject({
    connected: [],
    needsReconnect: ["google_drive"],
  });
});
