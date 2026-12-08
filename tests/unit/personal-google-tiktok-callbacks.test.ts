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
  cookie: "",
  phase: null as Actor | null,
  googleSave: vi.fn(),
  tiktokSave: vi.fn(),
  exchange: vi.fn(),
  account: vi.fn(),
  fetch: vi.fn(),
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
  runInTenantPhase: async (actor: Actor, work: () => Promise<unknown>) => {
    const previous = m.phase;
    m.phase = actor;
    try {
      return await work();
    } finally {
      m.phase = previous;
    }
  },
}));
vi.mock("@/lib/db/write-incident", () => ({
  reportReadOnlyWrite: async () => false,
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleDriveOAuthConfig: () => ({
    clientId: "synthetic-client",
    clientSecret: "synthetic-client-secret",
    redirectUri:
      "https://preview.example/api/integrations/google-drive/callback",
    authSecret: "synthetic-personal-oauth-state-secret",
  }),
  saveGoogleDriveTokens: m.googleSave,
}));
vi.mock("@/lib/integrations/tiktok/config", () => ({
  tiktokStateSecret: () => "synthetic-personal-oauth-state-secret",
}));
vi.mock("@/lib/integrations/tiktok/store", () => ({
  saveTiktokConnection: m.tiktokSave,
}));
vi.mock("@/lib/integrations/tiktok/api", () => ({
  exchangeAuthorizationCode: m.exchange,
  fetchAccount: m.account,
}));

import { GET as google } from "@/app/api/integrations/google-drive/callback/route";
import { GET as tiktok } from "@/app/api/integrations/tiktok/callback/route";
import { createGoogleDriveOAuthState } from "@/lib/integrations/google-drive/oauth-state";
import { createTiktokState } from "@/lib/integrations/tiktok/state";

const actor = {
  organizationId: "10000000-0000-4000-8000-000000000001",
  userId: "20000000-0000-4000-8000-000000000001",
};
const context: Context = {
  organizationId: actor.organizationId,
  role: "member",
  user: { id: actor.userId, type: "regular" },
};
const secret = "synthetic-personal-oauth-state-secret";

beforeEach(() => {
  vi.clearAllMocks();
  m.context = structuredClone(context);
  m.phase = null;
  vi.stubGlobal("fetch", m.fetch);
  m.fetch.mockImplementation(async () => {
    assert.equal(m.phase, null);
    return Response.json({
      access_token: "synthetic-google-access",
      refresh_token: "synthetic-google-refresh",
      expires_in: 3600,
    });
  });
  m.exchange.mockImplementation(async () => {
    assert.equal(m.phase, null);
    return {
      ok: true,
      value: {
        accessToken: "synthetic-tiktok-access",
        refreshToken: "synthetic-tiktok-refresh",
        openId: "my-profile",
      },
    };
  });
  m.account.mockImplementation(async () => {
    assert.equal(m.phase, null);
    return {
      ok: true,
      value: {
        openId: "my-profile",
        displayName: "My account",
        avatarUrl: null,
        unionId: null,
      },
    };
  });
  m.googleSave.mockImplementation(async () => {
    assert.deepEqual(m.phase, actor);
  });
  m.tiktokSave.mockImplementation(async () => {
    assert.deepEqual(m.phase, actor);
    return true;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function callback(provider: "google_drive" | "tiktok") {
  const ticket =
    provider === "google_drive"
      ? createGoogleDriveOAuthState(actor.organizationId, actor.userId, secret)
      : createTiktokState(actor, secret);
  m.cookie = ticket.cookie;
  const cookie =
    provider === "google_drive"
      ? `google_drive_oauth_state=${encodeURIComponent(ticket.cookie)}; google_drive_oauth_verifier=synthetic-valid-pkce-verifier-for-this-isolated-test; `
      : "";
  const request = new Request(
    `https://preview.example/api/integrations/${provider === "google_drive" ? "google-drive" : provider}/callback?code=synthetic-code&state=${ticket.nonce}`,
    {
      headers: { cookie: `${cookie}oauth_return_to=%2Fchat%2Fpending-task` },
    }
  );
  return provider === "google_drive" ? google(request) : tiktok(request);
}

describe.each(["google_drive", "tiktok"] as const)(
  "preserved %s callback ownership",
  (provider) => {
    it.each([
      [
        "another same-workspace user",
        {
          ...context,
          user: { id: "20000000-0000-4000-8000-000000000002", type: "regular" },
        },
      ],
      [
        "a different workspace",
        { ...context, organizationId: "10000000-0000-4000-8000-000000000002" },
      ],
      ["a guest", { ...context, user: { id: actor.userId, type: "guest" } }],
      ["an invalid role", { ...context, role: "viewer" }],
      ["no session", null],
    ] as const)(
      "rejects %s before a provider request or credential write",
      async (_label, value) => {
        m.context = value;
        const response = await callback(provider);
        expect(response.headers.get("location")).toContain(
          `connect_error=${provider}`
        );
        for (const fn of [
          m.fetch,
          m.exchange,
          m.account,
          m.googleSave,
          m.tiktokSave,
        ]) {
          expect(fn).not.toHaveBeenCalled();
        }
      }
    );

    it("lets the original member authorize their own account and return to the chat", async () => {
      const response = await callback(provider);
      expect(response.headers.get("location")).toBe(
        `https://preview.example/chat/pending-task?connected=${provider}`
      );
      if (provider === "google_drive") {
        expect(m.googleSave).toHaveBeenCalledWith(
          actor.organizationId,
          expect.objectContaining({ accessToken: "synthetic-google-access" }),
          actor.userId
        );
      } else {
        expect(m.tiktokSave).toHaveBeenCalledWith(
          expect.objectContaining(actor)
        );
      }
      assert.equal(m.phase, null);
    });
  }
);
