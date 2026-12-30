import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Context {
  organizationId: string;
  role: string;
  user: { id: string; type: string };
}
const m = vi.hoisted(() => ({
  context: null as Context | null,
  cookie: "",
  phase: null as { organizationId: string; userId: string } | null,
  savedPhase: null as { organizationId: string; userId: string } | null,
  fetch: vi.fn(),
  save: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: async () =>
    m.context && ["member", "admin", "owner"].includes(m.context.role)
      ? m.context
      : null,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: m.cookie }) }),
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (
    actor: typeof m.phase,
    work: () => Promise<unknown>
  ) => {
    const previous = m.phase;
    m.phase = actor;
    try {
      return await work();
    } finally {
      m.phase = previous;
    }
  },
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  saveOAuthConnection: m.save,
}));
vi.mock("@/lib/integrations/oauth/app-connect-routes", () => ({
  finishAppConnect: vi.fn(),
}));

import { GET as genericCallback } from "@/app/api/integrations/[provider]/callback/route";
import { GET as xCallback } from "@/app/api/integrations/x/callback/route";
import { createOAuthState } from "@/lib/integrations/oauth/state";

const actor: Context = {
  organizationId: "workspace-a",
  role: "member",
  user: { id: "user-a", type: "regular" },
};
const secret = "synthetic-oauth-state-secret-for-isolation-tests";
const credential = "synthetic-personal-connector-access-value";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AUTH_SECRET", secret);
  vi.stubEnv("GITHUB_CLIENT_ID", "synthetic-github-client");
  vi.stubEnv("GITHUB_CLIENT_SECRET", "synthetic-github-secret");
  vi.stubEnv("X_CLIENT_ID", "synthetic-x-client");
  vi.stubEnv("X_CLIENT_SECRET", "synthetic-x-secret");
  vi.stubGlobal("fetch", m.fetch);
  m.context = structuredClone(actor);
  m.phase = null;
  m.savedPhase = null;
  m.fetch.mockImplementation(async (url: string) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(m.phase, null);
    return Response.json(
      url.includes("token")
        ? {
            access_token: credential,
            refresh_token: "synthetic-refresh-value",
            expires_in: 3600,
          }
        : {
            id: "provider-account-a",
            login: "person-a",
            data: { id: "provider-account-a", username: "person-a" },
          }
    );
  });
  m.save.mockImplementation(async () => {
    m.savedPhase = m.phase;
    return true;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function callback(provider: "github" | "x") {
  const signed = createOAuthState(
    provider,
    actor.organizationId,
    actor.user.id,
    secret,
    provider === "x"
      ? {
          codeVerifier:
            "synthetic-pkce-verifier-with-at-least-forty-three-characters",
        }
      : undefined
  );
  m.cookie = signed.cookie;
  const request = new Request(
    `https://preview.example/api/integrations/${provider}/callback?code=synthetic-code&state=${signed.nonce}&userId=user-b`,
    {
      headers: { cookie: "oauth_return_to=%2Fchat%2Fpending-task" },
    }
  );
  return provider === "x"
    ? xCallback(request)
    : genericCallback(request, { params: Promise.resolve({ provider }) });
}

describe.each(["github", "x"] as const)(
  "%s personal OAuth callback",
  (provider) => {
    it.each([
      [
        "another member in the same workspace",
        { ...actor, user: { id: "user-b", type: "regular" } },
      ],
      [
        "the same user in another workspace",
        { ...actor, organizationId: "workspace-b" },
      ],
      ["a guest", { ...actor, user: { id: "user-a", type: "guest" } }],
      ["a missing session", null],
      ["an invalid role", { ...actor, role: "viewer" }],
    ] as const)(
      "refuses %s before exchanging or saving the signed grant",
      async (_label, context) => {
        m.context = context;
        const response = await callback(provider);
        expect(response.status).toBe(307);
        expect(response.headers.get("location")).toContain(
          `connect_error=${provider}`
        );
        expect(m.fetch).not.toHaveBeenCalled();
        expect(m.save).not.toHaveBeenCalled();
      }
    );

    it("binds the authorized member's grant to their session and returns to the pending chat", async () => {
      const response = await callback(provider);
      expect(response.headers.get("location")).toBe(
        `https://preview.example/chat/pending-task?connected=${provider}`
      );
      expect(m.fetch).toHaveBeenCalledTimes(2);
      expect(m.save).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          organizationId: "workspace-a",
          userId: "user-a",
          provider,
          tokens: expect.objectContaining({ accessToken: credential }),
        })
      );
      expect(m.savedPhase).toEqual({
        organizationId: actor.organizationId,
        userId: actor.user.id,
      });
      expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
      assert.equal(m.phase, null);
    });

    it("does not claim connection success when own-account storage fails", async () => {
      m.save.mockResolvedValue(false);
      const response = await callback(provider);
      expect(response.headers.get("location")).toContain(
        `connect_error=${provider}`
      );
      expect(response.headers.get("location")).not.toContain("?connected=");
    });
  }
);
