import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectorActorPhase } from "../support/connector-actor";

const { getOAuthConnection, isN8nConnected, listWorkspaceIntegrations } =
  vi.hoisted(() => ({
    getOAuthConnection: vi.fn(),
    isN8nConnected: vi.fn(),
    listWorkspaceIntegrations: vi.fn(),
  }));

vi.mock("@/lib/integrations/tiktok/store", () => ({
  getTiktokConnectionView: async () => ({ connected: false }),
}));
vi.mock("@/lib/integrations/n8n/store", () => ({ isN8nConnected }));
vi.mock("@/lib/integrations/catalog", () => ({ listWorkspaceIntegrations }));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleConnectionHealth: vi.fn(),
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getOAuthConnection,
}));

import { getLiveIntegrationStatus } from "@/lib/integrations/live-status";

describe("n8n connection status in the directory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOAuthConnection.mockResolvedValue(null);
    listWorkspaceIntegrations.mockResolvedValue([
      { providerId: "n8n", status: "revoked" },
    ]);
  });

  it("prefers the workspace's dedicated connection over a stale catalog row", async () => {
    isN8nConnected.mockResolvedValue(true);

    const status = await getLiveIntegrationStatus("workspace-1", {
      googleConfigured: false,
      runDb: connectorActorPhase("workspace-1"),
    });

    expect(isN8nConnected).toHaveBeenCalledWith(
      "workspace-1",
      "synthetic-user"
    );
    expect(status.connected.has("n8n")).toBe(true);
    expect(status.needsReconnect.has("n8n")).toBe(false);
  });

  it("leaves reconnect guidance when there is no dedicated connection", async () => {
    isN8nConnected.mockResolvedValue(false);

    const status = await getLiveIntegrationStatus("workspace-1", {
      googleConfigured: false,
      runDb: connectorActorPhase("workspace-1"),
    });

    expect(status.connected.has("n8n")).toBe(false);
    expect(status.needsReconnect.has("n8n")).toBe(true);
  });
});

it("keeps new Meta and LinkedIn grants visible without a catalog row", async () => {
  isN8nConnected.mockResolvedValue(false);
  listWorkspaceIntegrations.mockResolvedValue([]);
  getOAuthConnection.mockImplementation(async (_workspaceId, provider) =>
    ["meta", "linkedin"].includes(provider) ? { accountName: "Example" } : null
  );

  const status = await getLiveIntegrationStatus("workspace-1", {
    googleConfigured: false,
    runDb: connectorActorPhase("workspace-1"),
  });

  expect([...status.connected]).toEqual(["meta", "linkedin"]);
});
