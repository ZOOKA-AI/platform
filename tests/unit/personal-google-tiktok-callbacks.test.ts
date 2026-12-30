import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireTestValue } from "@/tests/helpers/require-test-value";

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
import {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_GMAIL_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
  type GoogleConsentProfile,
} from "@/lib/integrations/google-drive/token-response";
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
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(m.phase, null);
    return Response.json({
      access_token: "synthetic-google-access",
      refresh_token: "synthetic-google-refresh",
      scope: GOOGLE_DRIVE_SCOPE,
      expires_in: 3600,
    });
  });
  m.exchange.mockImplementation(async () => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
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
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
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
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(m.phase, actor);
  });
  m.tiktokSave.mockImplementation(async () => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.deepEqual(m.phase, actor);
    return true;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function callback(
  provider: "google_drive" | "tiktok",
  profile: GoogleConsentProfile = "workspace",
  cancelled = false
) {
  const ticket =
    provider === "google_drive"
      ? await createGoogleDriveOAuthState(
          actor.organizationId,
          actor.userId,
          secret,
          profile
        )
      : createTiktokState(actor, secret);
  m.cookie = ticket.cookie;
  const cookie =
    provider === "google_drive"
      ? `google_drive_oauth_state=${encodeURIComponent(ticket.cookie)}; google_drive_oauth_verifier=synthetic-valid-pkce-verifier-for-this-isolated-test; `
      : "";
  const request = new Request(
    `https://preview.example/api/integrations/${provider === "google_drive" ? "google-drive" : provider}/callback?${cancelled ? "error=access_denied" : "code=synthetic-code"}&state=${ticket.nonce}`,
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
      const target = new URL(
        requireTestValue(response.headers.get("location"))
      );
      expect(target.origin + target.pathname).toBe(
        "https://preview.example/chat/pending-task"
      );
      expect(target.searchParams.get("connected")).toBe(provider);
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

describe("personal Google product consent", () => {
  function grant(scope?: string) {
    m.fetch.mockResolvedValue(
      Response.json({
        access_token: "synthetic-access",
        refresh_token: "synthetic-refresh",
        expires_in: 3600,
        token_type: "Bearer",
        scope,
      })
    );
  }

  it.each([
    ["gmail-read", GOOGLE_GMAIL_SCOPE, "gmail"],
    ["calendar", GOOGLE_CALENDAR_SCOPE, "google_calendar"],
    ["drive", GOOGLE_DRIVE_SCOPE, "google_drive"],
    ["workspace-read", GOOGLE_GMAIL_SCOPE, "gmail"],
    ["gmail", GOOGLE_GMAIL_SEND_SCOPE, "gmail"],
  ] as const)(
    "stores only actual %s grant for the bound actor",
    async (profile, scope, provider) => {
      grant(`${scope} ${scope}`);
      const result = await callback("google_drive", profile);
      const target = new URL(requireTestValue(result.headers.get("location")));
      expect(target.pathname).toBe("/chat/pending-task");
      expect(target.searchParams.get("connected")).toBe(provider);
      expect(target.searchParams.get("googleProducts")).toBe(
        scope === GOOGLE_GMAIL_SEND_SCOPE ? "" : provider
      );
      expect(m.googleSave).toHaveBeenCalledWith(
        actor.organizationId,
        expect.objectContaining({ scope }),
        actor.userId
      );
    }
  );

  it.each([
    ["gmail-read", GOOGLE_DRIVE_SCOPE],
    ["gmail-read", `${GOOGLE_GMAIL_SCOPE} ${GOOGLE_GMAIL_SEND_SCOPE}`],
    ["calendar", GOOGLE_GMAIL_SCOPE],
    ["workspace", ""],
    ["workspace", undefined],
  ] as const)(
    "rejects a consent mismatch or missing grant before credential replacement",
    async (profile, scope) => {
      grant(scope);
      const result = await callback("google_drive", profile);
      expect(result.headers.get("location")).toContain("connect_error=");
      expect(m.googleSave).not.toHaveBeenCalled();
    }
  );

  it("reports all actual read products after a partial combined grant", async () => {
    grant(`${GOOGLE_GMAIL_SCOPE} ${GOOGLE_CALENDAR_SCOPE}`);
    const result = await callback("google_drive", "workspace");
    const target = new URL(requireTestValue(result.headers.get("location")));
    expect(target.searchParams.get("googleProducts")).toBe(
      "gmail,google_calendar"
    );
  });

  it("keeps prior grants intact when the owner cancels", async () => {
    const result = await callback("google_drive", "calendar", true);
    expect(result.headers.get("location")).toContain("connect_error=");
    expect(m.fetch).not.toHaveBeenCalled();
    expect(m.googleSave).not.toHaveBeenCalled();
  });
});
