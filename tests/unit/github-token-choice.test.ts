import { afterEach, describe, expect, it, vi } from "vitest";

const getStoredOAuthTokenBundle = vi.fn();
const getOAuthAccessToken = vi.fn();
const getIntegrationTokens = vi.fn();
vi.mock("@/lib/integrations/github/token-refresh", () => ({
  // Same answer as the real helper when no refresh is possible: the stored token while current.
  getFreshGitHubOAuthToken: async (org: string) => {
    const b = (await getStoredOAuthTokenBundle(org, "github")) as {
      tokens?: { accessToken?: string };
      tokenExpiresAt?: Date | null;
    } | null;
    return b?.tokens?.accessToken &&
      (!b.tokenExpiresAt || b.tokenExpiresAt.getTime() > Date.now() + 60_000)
      ? b.tokens.accessToken
      : null;
  },
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getStoredOAuthTokenBundle,
  getOAuthAccessToken,
}));
vi.mock("@/lib/integrations/catalog", () => ({ getIntegrationTokens }));

const { createGitHubTools } = await import("@/lib/ai/tools/github");

/**
 * Production 2026-11-29: the GitHub OAuth row expired on 2026-11-19 and was still sent first, so
 * every read answered "GitHub rejected the stored token" while a valid token was stored.
 */
async function authHeaderSent(): Promise<string | null> {
  let sent: string | null = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      sent = new Headers(init?.headers).get("authorization");
      return new Response("[]", { status: 200 });
    })
  );
  const tools = createGitHubTools("org-1") as unknown as Record<
    string,
    { execute: (i: unknown, o: unknown) => Promise<unknown> }
  >;
  await tools.listGitHubRepos.execute({}, { toolCallId: "t", messages: [] });
  return sent;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("GitHub uses a token that still works", () => {
  it("an expired OAuth token is skipped for the stored valid one", async () => {
    getStoredOAuthTokenBundle.mockResolvedValue({
      tokens: { accessToken: "oauth-expired" },
      tokenExpiresAt: new Date("2026-11-19T07:43:28Z"),
    });
    getIntegrationTokens.mockResolvedValue({ accessToken: "stored-valid" });
    expect(await authHeaderSent()).toMatch(/stored-valid$/);
  });

  it("a current OAuth token is still preferred", async () => {
    getStoredOAuthTokenBundle.mockResolvedValue({
      tokens: { accessToken: "oauth-current" },
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
    });
    getIntegrationTokens.mockResolvedValue({ accessToken: "stored-valid" });
    expect(await authHeaderSent()).toMatch(/oauth-current$/);
  });

  it("with nothing else stored, the expired token is sent so GitHub answers AUTH_EXPIRED honestly", async () => {
    getStoredOAuthTokenBundle.mockResolvedValue({
      tokens: { accessToken: "oauth-expired" },
      tokenExpiresAt: new Date("2026-11-19T07:43:28Z"),
    });
    getIntegrationTokens.mockResolvedValue(null);
    expect(await authHeaderSent()).toMatch(/oauth-expired$/);
  });
});
