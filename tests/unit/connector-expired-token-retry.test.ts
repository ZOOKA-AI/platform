import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { connectorActorPhase } from "../support/connector-actor";

/** A one-click connection's short-lived access token is renewed once, not reported as broken. */
const { catalog, refresh } = vi.hoisted(() => ({
  catalog: {
    getIntegrationTokens: vi.fn(),
    getIntegrationUsage: vi.fn(async () => 0),
    recordIntegrationUsage: vi.fn(),
    appendAudit: vi.fn(),
    markConnectionError: vi.fn(),
  },
  refresh: {
    getTokenRenewer: vi.fn(),
    renewProviderToken: vi.fn(),
  },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/integrations/catalog", () => ({
  ...catalog,
  getIntegrationTokenBundle: async (
    workspaceId: string,
    providerId: string,
    userId: string
  ) => {
    const tokens = await catalog.getIntegrationTokens(
      workspaceId,
      providerId,
      userId
    );
    return tokens
      ? {
          tokens,
          connectionId: "synthetic-connection",
          encryptedTokens: "synthetic-ciphertext",
        }
      : null;
  },
}));
vi.mock("@/lib/integrations/connectors/token-refresh", () => refresh);
// The outbound guard's DNS check is covered elsewhere; here only the retry is under test.
vi.mock("@/lib/studio/outbound-guard", () => ({
  guardedFetch: (url: string, init: RequestInit) => fetch(url, init),
}));

import { runConnectorOperation } from "@/lib/integrations/connectors/execute";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("an expired one-click token is renewed and the read retried with the new one", async () => {
  catalog.getIntegrationTokens.mockResolvedValue({
    accessToken: "old-token",
    connectedVia: "oauth",
  });
  refresh.getTokenRenewer.mockReturnValue(() => null);
  refresh.renewProviderToken.mockResolvedValue("fresh-token");
  const seen: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const auth = new Headers(init.headers).get("authorization") ?? "";
      seen.push(auth);
      return auth === "Bearer fresh-token"
        ? jsonResponse({ results: [{ id: "1" }] })
        : jsonResponse({ message: "expired" }, 401);
    })
  );

  const result = await runConnectorOperation({
    workspaceId: "ws-a",
    runDb: connectorActorPhase("ws-a"),
    providerId: "hubspot",
    operationId: "list_contacts",
  });

  assert.equal(result.ok, true);
  assert.deepEqual(seen, ["Bearer old-token", "Bearer fresh-token"]);
  assert.equal(refresh.renewProviderToken.mock.calls[0][0], "hubspot");
  assert.equal(refresh.renewProviderToken.mock.calls[0][1], "ws-a");
});

test("a provider with no renewer is not retried", async () => {
  catalog.getIntegrationTokens.mockResolvedValue({
    accessToken: "fixture-access-token-1",
  });
  refresh.getTokenRenewer.mockReturnValue(undefined);
  const fetchSpy = vi.fn(async () => jsonResponse({ ok: false }, 401));
  vi.stubGlobal("fetch", fetchSpy);

  const result = await runConnectorOperation({
    workspaceId: "ws-a",
    runDb: connectorActorPhase("ws-a"),
    providerId: "slack",
    operationId: "list_channels",
  });

  assert.equal(result.ok, false);
  assert.equal(fetchSpy.mock.calls.length, 1);
  assert.equal(refresh.renewProviderToken.mock.calls.length, 0);
});

test("a refused renewal leaves the first answer in place", async () => {
  catalog.getIntegrationTokens.mockResolvedValue({
    accessToken: "old-token",
    connectedVia: "oauth",
  });
  refresh.getTokenRenewer.mockReturnValue(() => null);
  refresh.renewProviderToken.mockResolvedValue(null);
  const fetchSpy = vi.fn(async () => jsonResponse({ message: "expired" }, 401));
  vi.stubGlobal("fetch", fetchSpy);

  const result = await runConnectorOperation({
    workspaceId: "ws-a",
    runDb: connectorActorPhase("ws-a"),
    providerId: "hubspot",
    operationId: "list_contacts",
  });

  assert.equal(result.ok, false);
  assert.equal(fetchSpy.mock.calls.length, 1);
});
