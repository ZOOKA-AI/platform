import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Actor {
  organizationId: string;
  userId: string;
}
interface Context {
  organizationId: string;
  role: string;
  user: { id: string; type: string };
}
const m = vi.hoisted(() => ({
  context: null as Context | null,
  phase: null as Actor | null,
  connections: new Map<string, { accountName: string; accessToken: string }>(),
  getOAuth: vi.fn(),
  deleteOAuth: vi.fn(),
  list: vi.fn(),
  disconnect: vi.fn(),
  save: vi.fn(),
  read: vi.fn(),
  probe: vi.fn(),
  live: vi.fn(),
  executable: vi.fn(),
  n8nRead: vi.fn(),
  n8nSave: vi.fn(),
  n8nDelete: vi.fn(),
  n8nValidate: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: async () =>
    m.context && ["member", "admin", "owner"].includes(m.context.role)
      ? m.context
      : null,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (actor: Actor, work: () => Promise<unknown>) => {
    const before = m.phase;
    m.phase = actor;
    try {
      return await work();
    } finally {
      m.phase = before;
    }
  },
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: async (
    _org: string,
    runDb: (work: () => Promise<unknown>) => Promise<unknown>
  ) => {
    await runDb(async () => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.deepEqual(m.phase, currentActor());
    });
    return {
      canConnectIntegrations: true,
      isPaid: false,
      canUseAgentMode: false,
    };
  },
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getOAuthConnection: m.getOAuth,
  deleteOAuthConnection: m.deleteOAuth,
  getOAuthAccessToken: m.read,
  saveOAuthConnection: m.save,
}));
vi.mock("@/lib/integrations/catalog", () => ({
  listWorkspaceIntegrations: m.list,
  disconnectIntegration: m.disconnect,
  saveIntegrationConnection: m.save,
  getIntegrationTokens: m.read,
}));
vi.mock("@/lib/integrations/connectors/probe", () => ({
  probeIntegration: m.probe,
}));
vi.mock("@/lib/integrations/live-status", () => ({
  getLiveIntegrationStatus: m.live,
}));
vi.mock("@/lib/integrations/executable", () => ({
  executableProviders: m.executable,
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  isGoogleDriveConfigured: () => true,
}));
vi.mock("@/lib/integrations/n8n/server", () => ({
  validateN8nCredentials: m.n8nValidate,
}));
vi.mock("@/lib/integrations/n8n/store", () => ({
  getN8nCredentials: m.n8nRead,
  saveN8nCredentials: m.n8nSave,
  deleteN8nCredentials: m.n8nDelete,
  normalizeN8nBaseUrl: (value: string) => value,
}));
vi.mock("@/lib/studio/outbound-guard", () => ({
  guardedFetch: (...args: unknown[]) => m.fetch(...args),
}));

import { POST as probe } from "@/app/api/integrations/[provider]/probe/route";
import {
  DELETE as disconnect,
  GET as status,
} from "@/app/api/integrations/[provider]/route";
import { POST as token } from "@/app/api/integrations/[provider]/token/route";
import {
  POST as n8nConnect,
  DELETE as n8nDelete,
  GET as n8nStatus,
} from "@/app/api/integrations/n8n/route";
import { GET as directory } from "@/app/api/integrations/smart-connect/route";
import { GET as liveStatus } from "@/app/api/integrations/status/route";

const context: Context = {
  organizationId: "workspace-a",
  role: "member",
  user: { id: "user-a", type: "regular" },
};
const credential = "synthetic-personal-access-value-for-tests";
const currentContext = () => {
  // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
  assert.ok(m.context);
  return m.context;
};
const currentActor = () => ({
  organizationId: currentContext().organizationId,
  userId: currentContext().user.id,
});
const key = (org: string, userId: string, provider: string) =>
  `${org}:${userId}:${provider}`;
const params = (provider: string) => ({
  params: Promise.resolve({ provider }),
});
const request = (path: string, body?: unknown) =>
  new Request(
    `https://preview.example/api/integrations/${path}`,
    body === undefined
      ? {
          headers: {
            "x-displayed-organization-id":
              m.context?.organizationId ?? context.organizationId,
          },
        }
      : {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-displayed-organization-id":
              m.context?.organizationId ?? context.organizationId,
          },
          body: JSON.stringify(body),
        }
  );

beforeEach(() => {
  vi.resetAllMocks();
  m.context = structuredClone(context);
  m.phase = null;
  m.connections = new Map([
    [
      key("workspace-a", "user-a", "github"),
      {
        accountName: "A personal account",
        accessToken: "synthetic-a-private-value",
      },
    ],
    [
      key("workspace-a", "user-b", "github"),
      {
        accountName: "B personal account",
        accessToken: "synthetic-b-private-value",
      },
    ],
    [
      key("workspace-a", "legacy", "github"),
      {
        accountName: "Old platform account",
        accessToken: "synthetic-legacy-private-value",
      },
    ],
  ]);
  m.getOAuth.mockImplementation(
    async (org: string, provider: string, userId: string) => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.deepEqual(m.phase, currentActor());
      const row = m.connections.get(key(org, userId ?? "legacy", provider));
      return row
        ? {
            accountName: row.accountName,
            connectedAt: new Date(0),
            avatarUrl: null,
          }
        : null;
    }
  );
  const remove = async (org: string, provider: string, userId: string) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(m.phase, currentActor());
    m.connections.delete(key(org, userId ?? "legacy", provider));
    return true;
  };
  m.deleteOAuth.mockImplementation(remove);
  m.disconnect.mockImplementation(remove);
  m.list.mockResolvedValue([]);
  m.read.mockResolvedValue({ accessToken: credential });
  m.save.mockImplementation(
    async (input: { workspaceId: string; userId: string }) => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.deepEqual(m.phase, currentActor());
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.equal(input.workspaceId, "workspace-a");
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.equal(input.userId, "user-a");
    }
  );
  m.fetch.mockImplementation(async () => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(m.phase, null);
    return Response.json({
      ok: true,
      team: "My connected team",
      user: "My bot",
    });
  });
  m.probe.mockResolvedValue({ ok: true, state: "VERIFIED", code: "ok" });
  m.live.mockImplementation(
    async (
      org: string,
      options: { runDb: (work: () => Promise<unknown>) => Promise<unknown> }
    ) => {
      await options.runDb(async () => {
        // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
        assert.deepEqual(m.phase, currentActor());
      });
      return {
        connected: new Set(
          org === "workspace-a" && m.context?.user.id === "user-a"
            ? ["github"]
            : []
        ),
        needsReconnect: new Set(),
      };
    }
  );
  m.executable.mockImplementation(async (org: string, userId: string) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(m.phase, currentActor());
    return org === "workspace-a" && userId === "user-a"
      ? { github: "2026-12-08T00:00:00.000Z" }
      : {};
  });
  m.n8nRead.mockImplementation(async (org: string, userId: string) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(m.phase, currentActor());
    return org === "workspace-a" && userId === "user-a"
      ? { baseUrl: "https://personal.example.test", apiKey: credential }
      : null;
  });
  m.n8nValidate.mockImplementation(async () => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(m.phase, null);
    return { ok: true, workflowCount: 1 };
  });
  m.n8nSave.mockImplementation(async () => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(m.phase, currentActor());
    return true;
  });
  m.n8nDelete.mockImplementation(async () => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(m.phase, currentActor());
    return true;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("personal connector route boundaries", () => {
  it("shows each member only their own account and never adopts an old shared account", async () => {
    const a = await status(request("github?userId=user-b"), params("github"));
    expect(await a.json()).toMatchObject({
      connected: true,
      accountName: "A personal account",
    });
    currentContext().user.id = "user-b";
    expect(
      await (await status(request("github"), params("github"))).json()
    ).toMatchObject({ accountName: "B personal account" });
    currentContext().user.id = "user-c";
    expect(
      await (await status(request("github"), params("github"))).json()
    ).toMatchObject({ connected: false, accountName: null });
    expect(m.getOAuth).toHaveBeenNthCalledWith(
      1,
      "workspace-a",
      "github",
      "user-a"
    );
  });

  it("allows a member to revoke only their account even when another user is named in the request", async () => {
    const response = await disconnect(
      request("github?userId=user-b&organizationId=workspace-b"),
      params("github")
    );
    expect(await response.json()).toMatchObject({ connected: false });
    expect(m.connections.has(key("workspace-a", "user-a", "github"))).toBe(
      false
    );
    expect(m.connections.has(key("workspace-a", "user-b", "github"))).toBe(
      true
    );
    expect(m.connections.has(key("workspace-a", "legacy", "github"))).toBe(
      true
    );
    expect(m.deleteOAuth).toHaveBeenCalledWith(
      "workspace-a",
      "github",
      "user-a"
    );
  });

  it("does not report successful removal when the store refuses it", async () => {
    m.deleteOAuth.mockResolvedValue(false);
    const response = await disconnect(request("github"), params("github"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "disconnect_failed" });
  });

  it("validates and retains a member's token under the session actor, outside provider transactions", async () => {
    const response = await token(
      request("slack/token", {
        token: credential,
        userId: "user-b",
        workspaceId: "workspace-b",
      }),
      params("slack")
    );
    expect(response.status).toBe(200);
    expect(m.save).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "workspace-a",
        userId: "user-a",
        connectedBy: "user-a",
      })
    );
    expect(m.read).toHaveBeenCalledWith("workspace-a", "slack", "user-a");
    expect(JSON.stringify(await response.json())).not.toContain(credential);
  });

  it("does not claim connected when the stored token cannot be read back for its owner", async () => {
    m.read.mockResolvedValue(null);
    const response = await token(
      request("slack/token", { token: credential }),
      params("slack")
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "storage_failed" });
  });

  it("retains a manual OAuth token only for the current user and verifies its own stored value", async () => {
    m.fetch.mockImplementation(async () => {
      assert.equal(m.phase, null);
      return Response.json({ id: 21, login: "personal-github-account" });
    });
    m.save.mockImplementation(async (input) => {
      assert.deepEqual(m.phase, currentActor());
      expect(input).toMatchObject({
        organizationId: "workspace-a",
        userId: "user-a",
        provider: "github",
      });
      return true;
    });
    m.read.mockImplementation(async (org, provider, userId) => {
      assert.deepEqual(m.phase, currentActor());
      expect([org, provider, userId]).toEqual([
        "workspace-a",
        "github",
        "user-a",
      ]);
      return credential;
    });
    const response = await token(
      request("github/token", { token: credential, userId: "user-b" }),
      params("github")
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      connected: true,
      accountName: "personal-github-account",
      encryptedRoundTrip: true,
    });
  });

  it("returns a safe storage failure when the OAuth credential store throws", async () => {
    m.save.mockRejectedValue(
      new Error(`synthetic-storage-failure: ${credential}`)
    );
    const response = await token(
      request("github/token", { token: credential }),
      params("github")
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "storage_failed" });
    expect(m.read).not.toHaveBeenCalled();
  });

  it("probes using the current member, ignoring a different body or query actor", async () => {
    const response = await probe(
      request("github/probe?userId=user-b", { userId: "user-b" }),
      params("github")
    );
    expect(response.status).toBe(200);
    expect(m.probe).toHaveBeenCalledExactlyOnceWith({
      workspaceId: "workspace-a",
      userId: "user-a",
      providerId: "github",
      runDb: expect.objectContaining({ actor: currentActor() }),
    });
  });

  it("binds the live directory, executable evidence and status to the signed-in member", async () => {
    const a = await (
      await directory(request("smart-connect?userId=user-b"))
    ).json();
    expect(a).toMatchObject({
      canTest: true,
      scope: "user",
      stored: { connected: ["github"] },
      executable: { github: expect.any(String) },
    });
    currentContext().user.id = "user-b";
    const b = await (await directory(request("smart-connect"))).json();
    expect(b).toMatchObject({
      canTest: true,
      stored: { connected: [] },
      executable: {},
    });
    expect(await (await liveStatus()).json()).toEqual({
      connected: [],
      needsReconnect: [],
      invalidCredentials: [],
    });
    expect(m.executable).toHaveBeenLastCalledWith("workspace-a", "user-b");
  });

  it("keeps personal n8n connect, read and revoke separate for users in the same workspace", async () => {
    expect(await (await n8nStatus()).json()).toEqual({
      connected: true,
      baseUrl: "https://personal.example.test",
    });
    const connected = await n8nConnect(
      request("n8n", {
        baseUrl: "https://personal.example.test",
        apiKey: credential,
        userId: "user-b",
      })
    );
    expect(connected.status).toBe(200);
    expect(m.n8nSave).toHaveBeenCalledWith(
      "workspace-a",
      expect.any(Object),
      "user-a"
    );
    await n8nDelete();
    expect(m.n8nDelete).toHaveBeenCalledWith("workspace-a", "user-a");
    currentContext().user.id = "user-b";
    expect(await (await n8nStatus()).json()).toEqual({
      connected: false,
      baseUrl: null,
    });
  });

  it.each([
    null,
    { ...context, user: { id: "user-a", type: "guest" } },
    { ...context, role: "viewer" },
  ])(
    "refuses an unauthenticated, guest or invalid-role actor before any connector operation",
    async (actor) => {
      m.context = actor;
      for (const response of await Promise.all([
        status(request("github"), params("github")),
        disconnect(request("github"), params("github")),
        token(request("slack/token", { token: credential }), params("slack")),
        probe(request("github/probe", {}), params("github")),
        directory(request("smart-connect")),
        liveStatus(),
        n8nStatus(),
        n8nDelete(),
      ])) {
        expect(response.status).toBe(401);
      }
      for (const fn of [
        m.getOAuth,
        m.deleteOAuth,
        m.save,
        m.probe,
        m.live,
        m.executable,
        m.n8nRead,
        m.n8nDelete,
        m.fetch,
      ]) {
        expect(fn).not.toHaveBeenCalled();
      }
    }
  );
});
