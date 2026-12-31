import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  context: null as null | {
    organizationId: string;
    role: string;
    user: { id: string; type: string };
  },
  billing: vi.fn(),
  fetch: vi.fn(),
  save: vi.fn(),
  read: vi.fn(),
  n8nValidate: vi.fn(),
  n8nSave: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => m.context,
  requireWorkspaceRole: async () =>
    m.context && ["owner", "admin", "member"].includes(m.context.role)
      ? m.context
      : null,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_actor: unknown, work: () => Promise<unknown>) =>
    work(),
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/db/queries", () => ({
  getWorkspaceBilling: m.billing,
  getWorkspaceOwnerId: vi.fn(),
  getUserEmailById: vi.fn(),
}));
vi.mock("@/lib/billing/launch-program", () => ({
  isLaunchProgramOpen: () => false,
  hasLaunchSlot: async () => false,
}));
vi.mock("@/lib/integrations/catalog", () => ({
  saveIntegrationConnection: m.save,
  getIntegrationTokens: m.read,
}));
vi.mock("@/lib/integrations/n8n/server", () => ({
  validateN8nCredentials: m.n8nValidate,
}));
vi.mock("@/lib/integrations/n8n/store", () => ({
  saveN8nCredentials: m.n8nSave,
  normalizeN8nBaseUrl: (url: string) => url,
  getN8nCredentials: vi.fn(),
  deleteN8nCredentials: vi.fn(),
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleDriveOAuthConfig: () => ({
    clientId: "synthetic-client",
    redirectUri:
      "https://preview.example/api/integrations/google-drive/callback",
    authSecret: "synthetic-oauth-state-signing-value",
  }),
}));

import { GET as connect } from "@/app/api/integrations/[provider]/connect/route";
import { POST as token } from "@/app/api/integrations/[provider]/token/route";
import { GET as google } from "@/app/api/integrations/google-drive/connect/route";
import { POST as n8n } from "@/app/api/integrations/n8n/route";
import {
  assertCanConnect,
  assertCanUseAgent,
} from "@/lib/billing/assert-entitlement";
import { PLANS } from "@/lib/billing/entitlements";
import {
  finishAppConnect,
  startAppConnect,
} from "@/lib/integrations/oauth/app-connect-routes";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";

const CREDENTIAL = "synthetic-integration-credential-for-tests";
const workspace = {
  organizationId: "workspace-a",
  role: "owner",
  user: { id: "user-a", type: "regular" },
};
const param = (provider: string) => ({ params: Promise.resolve({ provider }) });
const request = (path: string, body?: object) =>
  new Request(`https://preview.example/api/integrations/${path}`, {
    ...(body
      ? {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-displayed-organization-id": workspace.organizationId,
          },
          body: JSON.stringify(body),
        }
      : {}),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", m.fetch);
  vi.stubEnv("OWNER_TESTING_EMAILS", "");
  vi.stubEnv("AUTH_SECRET", "synthetic-oauth-state-signing-value");
  vi.stubEnv("GITHUB_CLIENT_ID", "synthetic-github-client");
  vi.stubEnv("GITHUB_CLIENT_SECRET", "synthetic-github-client-secret");
  vi.stubEnv("SLACK_CLIENT_ID", "synthetic-slack-client");
  vi.stubEnv("SLACK_CLIENT_SECRET", "synthetic-slack-client-secret");
  m.context = structuredClone(workspace);
  m.billing.mockResolvedValue({ subscription: null, usage: { agentRuns: 0 } });
  m.fetch.mockResolvedValue(
    Response.json({ ok: true, team: "Synthetic team", user: "Synthetic bot" })
  );
  m.read.mockResolvedValue({ accessToken: CREDENTIAL });
  m.n8nValidate.mockResolvedValue({ ok: true, workflowCount: 1 });
  m.n8nSave.mockResolvedValue(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("authenticated Free connection contract", () => {
  it("permits connector setup without conferring Agent, usage or a paid grant", async () => {
    expect(await getWorkspaceEntitlements("workspace-a")).toMatchObject({
      plan: "free",
      grant: "none",
      isPaid: false,
      canConnectIntegrations: true,
      canUseAgentMode: false,
      agentRunsRemaining: 0,
      messagesLimit: 1000,
    });
    expect(PLANS.free.integrations).toBe("catalog");
    expect(() => assertCanConnect("free", "gmail")).not.toThrow();
    expect(() => assertCanConnect("free", "drive")).not.toThrow();
    expect(() => assertCanUseAgent("free")).toThrow("plan_required");
    expect(() => assertCanConnect("guest", "drive")).toThrow("plan_required");
    expect(await getWorkspaceEntitlements(null)).toMatchObject({
      canConnectIntegrations: false,
      canUseAgentMode: false,
    });
  });

  it.each(["owner", "admin", "member"])(
    "allows a Free %s to start configured OAuth and Google read access",
    async (role) => {
      assert.ok(m.context);
      m.context.role = role;
      const oauth = await connect(request("github/connect"), param("github"));
      expect(oauth.status).toBe(307);
      expect(new URL(oauth.headers.get("location") ?? "").hostname).toBe(
        "github.com"
      );
      const drive = await google(request("google-drive/connect?access=read"));
      const url = new URL(drive.headers.get("location") ?? "");
      expect(url.hostname).toBe("accounts.google.com");
      expect(url.searchParams.get("scope")).not.toContain("gmail.send");
      expect(m.fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["gmail&access=read", ["gmail.readonly"]],
    ["gmail", ["gmail.readonly", "gmail.send"]],
    ["calendar", ["calendar.events"]],
    ["drive", ["drive.readonly"]],
  ] as const)(
    "requests only the selected Google product for %s",
    async (product, scopes) => {
      const result = await google(
        request(`google-drive/connect?product=${product}`)
      );
      const url = new URL(result.headers.get("location") ?? "");
      expect(url.searchParams.get("scope")?.split(" ")).toEqual(
        scopes.map((s) => `https://www.googleapis.com/auth/${s}`)
      );
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    }
  );

  it.each([
    "calendar&access=read",
    "unknown",
    "gmail&product=calendar",
    "gmail&access=other",
  ])(
    "refuses unsupported or ambiguous Google consent %s",
    async (selection) => {
      const result = await google(
        request(`google-drive/connect?product=${selection}`)
      );
      expect(result.status).toBe(400);
      expect(result.headers.has("location")).toBe(false);
    }
  );

  it("stores a validated Free connection only for the session's workspace", async () => {
    const response = await token(
      request("slack/token", {
        token: CREDENTIAL,
        organizationId: "workspace-b",
        userId: "user-b",
        isPaid: true,
      }),
      param("slack")
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      connected: true,
      encryptedRoundTrip: true,
    });
    expect(m.save).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "workspace-a",
        userId: "user-a",
        connectedBy: "user-a",
      })
    );
    expect(m.read).toHaveBeenCalledWith("workspace-a", "slack", "user-a");
    expect(m.fetch).toHaveBeenCalledWith(
      "https://slack.com/api/auth.test",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("allows a Free n8n connection without triggering a workflow", async () => {
    const response = await n8n(
      request("n8n", {
        baseUrl: "https://automation.example.test",
        apiKey: CREDENTIAL,
      })
    );
    expect(response.status).toBe(200);
    expect(m.n8nSave).toHaveBeenCalledWith(
      "workspace-a",
      expect.any(Object),
      "user-a"
    );
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { ...workspace, user: { id: "user-a", type: "guest" } },
    { ...workspace, role: "viewer" },
  ])(
    "refuses anonymous, guest and invalid-role connection changes before storage/provider calls",
    async (context) => {
      m.context = context;
      expect(
        (
          await token(
            request("slack/token", { token: CREDENTIAL }),
            param("slack")
          )
        ).status
      ).toBe(401);
      expect(
        (
          await n8n(
            request("n8n", {
              baseUrl: "https://automation.example.test",
              apiKey: CREDENTIAL,
            })
          )
        ).status
      ).toBe(401);
      expect(
        (await connect(request("github/connect"), param("github"))).status
      ).toBe(403);
      expect((await google(request("google-drive/connect"))).status).toBe(403);
      expect(m.fetch).not.toHaveBeenCalled();
      expect(m.n8nValidate).not.toHaveBeenCalled();
      expect(m.save).not.toHaveBeenCalled();
      expect(m.n8nSave).not.toHaveBeenCalled();
    }
  );

  it("Free OAuth state cannot be finished in another workspace", async () => {
    const start = await startAppConnect(request("slack/connect"), "slack");
    const state = new URL(start.headers.get("location") ?? "").searchParams.get(
      "state"
    );
    const cookie = start.headers
      .get("set-cookie")
      ?.match(/oauth_state_slack=([^;]+)/)?.[1];
    expect(state).toBeTruthy();
    expect(cookie).toBeTruthy();
    m.context = { ...workspace, organizationId: "workspace-b" };
    const response = await finishAppConnect(
      new Request(
        `https://preview.example/api/integrations/slack/callback?code=synthetic-code&state=${state}`,
        {
          headers: { cookie: `oauth_state_slack=${cookie}` },
        }
      ),
      "slack"
    );
    expect(response.headers.get("location")).toContain("slack=error");
    expect(m.fetch).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
  });
});

vi.mock("@/lib/studio/outbound-guard", () => ({
  guardedFetch: (url: string, init?: RequestInit) => fetch(url, init),
}));
