import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireTestValue } from "@/tests/helpers/require-test-value";
import { connectorActorPhase } from "../support/connector-actor";

const store = vi.hoisted(() => ({
  getStoredOAuthTokenBundle: vi.fn(),
  updateOAuthTokensIfUnchanged: vi.fn(),
}));
vi.mock("@/lib/integrations/oauth/store", () => store);

const HOUR = 3_600_000;
const bundle = (
  expiresInMs: number,
  accessToken = "old-access",
  refreshToken: string | undefined = "old-refresh"
) => ({
  tokens: { accessToken, refreshToken },
  encryptedTokens: `enc-${accessToken}`,
  connectionId: "synthetic-connection",
  tokenExpiresAt: new Date(Date.now() + expiresInMs),
});

beforeEach(() => {
  vi.stubEnv("GITHUB_CLIENT_ID", "client-id");
  vi.stubEnv("GITHUB_CLIENT_SECRET", "client-secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  store.getStoredOAuthTokenBundle.mockReset();
  store.updateOAuthTokensIfUnchanged.mockReset();
});

describe("refreshGitHubTokenBundle", () => {
  it("exchanges the refresh token and keeps the rotated one", async () => {
    const { refreshGitHubTokenBundle } = await import(
      "@/lib/integrations/github/token-refresh"
    );
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            access_token: "new-access",
            refresh_token: "new-refresh",
            expires_in: 28_800,
            token_type: "bearer",
          }),
          { status: 200 }
        )
    ) as unknown as typeof fetch;
    const out = await refreshGitHubTokenBundle(
      { accessToken: "old", refreshToken: "old-refresh" },
      { clientId: "c", clientSecret: "s" },
      fetcher
    );
    expect(out?.tokens).toMatchObject({
      accessToken: "new-access",
      refreshToken: "new-refresh",
    });
    expect(
      requireTestValue(requireTestValue(out).expiresAt).getTime()
    ).toBeGreaterThan(Date.now() + 7 * HOUR);
    const [url, init] = (
      fetcher as unknown as { mock: { calls: [string, RequestInit][] } }
    ).mock.calls[0];
    expect(url).toBe("https://github.com/login/oauth/access_token");
    expect(JSON.parse(String(init.body))).toMatchObject({
      grant_type: "refresh_token",
      refresh_token: "old-refresh",
    });
  });

  it("treats GitHub's 200-with-error as a refusal, and does nothing without a refresh token", async () => {
    const { refreshGitHubTokenBundle } = await import(
      "@/lib/integrations/github/token-refresh"
    );
    const refused = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "bad_refresh_token" }), {
          status: 200,
        })
    ) as unknown as typeof fetch;
    expect(
      await refreshGitHubTokenBundle(
        { accessToken: "a", refreshToken: "r" },
        { clientId: "c", clientSecret: "s" },
        refused
      )
    ).toBeNull();
    const never = vi.fn() as unknown as typeof fetch;
    expect(
      await refreshGitHubTokenBundle(
        { accessToken: "a" },
        { clientId: "c", clientSecret: "s" },
        never
      )
    ).toBeNull();
    expect(never).not.toHaveBeenCalled();
  });
});

describe("getFreshGitHubOAuthToken", () => {
  it("returns a current token without calling GitHub", async () => {
    store.getStoredOAuthTokenBundle.mockResolvedValue(
      bundle(2 * HOUR, "current")
    );
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { getFreshGitHubOAuthToken } = await import(
      "@/lib/integrations/github/token-refresh"
    );
    expect(
      await getFreshGitHubOAuthToken("org", connectorActorPhase("org"))
    ).toBe("current");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refreshes an expired token and saves it only if nobody saved first", async () => {
    store.getStoredOAuthTokenBundle.mockResolvedValue(bundle(-10 * 60_000));
    store.updateOAuthTokensIfUnchanged.mockResolvedValue(true);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              access_token: "new-access",
              refresh_token: "new-refresh",
              expires_in: 28_800,
            }),
            { status: 200 }
          )
      )
    );
    const { getFreshGitHubOAuthToken } = await import(
      "@/lib/integrations/github/token-refresh"
    );
    expect(
      await getFreshGitHubOAuthToken("org-1", connectorActorPhase("org-1"))
    ).toBe("new-access");
    expect(store.updateOAuthTokensIfUnchanged).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-1",
        provider: "github",
        previousEncryptedTokens: "enc-old-access",
      })
    );
  });

  it("when a parallel request refreshed first, uses what it saved", async () => {
    store.getStoredOAuthTokenBundle
      .mockResolvedValueOnce(bundle(-10 * 60_000))
      .mockResolvedValueOnce(bundle(8 * HOUR, "saved-by-other"));
    store.updateOAuthTokensIfUnchanged.mockResolvedValue(false);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ access_token: "mine", expires_in: 28_800 }),
            { status: 200 }
          )
      )
    );
    const { getFreshGitHubOAuthToken } = await import(
      "@/lib/integrations/github/token-refresh"
    );
    expect(
      await getFreshGitHubOAuthToken("org", connectorActorPhase("org"))
    ).toBe("saved-by-other");
  });

  it("a refused refresh falls back to a token another request saved, else null", async () => {
    store.getStoredOAuthTokenBundle
      .mockResolvedValueOnce(bundle(-60 * 60_000))
      .mockResolvedValueOnce(bundle(-60 * 60_000));
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "bad_refresh_token" }), {
            status: 200,
          })
      )
    );
    const { getFreshGitHubOAuthToken } = await import(
      "@/lib/integrations/github/token-refresh"
    );
    expect(
      await getFreshGitHubOAuthToken("org", connectorActorPhase("org"))
    ).toBeNull();
    expect(store.updateOAuthTokensIfUnchanged).not.toHaveBeenCalled();
  });

  it("cannot refresh without the app credentials, and never without a stored row", async () => {
    const { getFreshGitHubOAuthToken } = await import(
      "@/lib/integrations/github/token-refresh"
    );
    store.getStoredOAuthTokenBundle.mockResolvedValue(null);
    expect(
      await getFreshGitHubOAuthToken("org", connectorActorPhase("org"))
    ).toBeNull();
    vi.stubEnv("GITHUB_CLIENT_SECRET", "");
    store.getStoredOAuthTokenBundle.mockResolvedValue(bundle(-60_000 * 10));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(
      await getFreshGitHubOAuthToken("org", connectorActorPhase("org"))
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
