import { describe, expect, it, vi } from "vitest";
import { createIntegrationSetupTools } from "@/lib/ai/tools/integration-setup";

const { getLiveIntegrationStatus, checkIntegrationReadiness } = vi.hoisted(
  () => ({
    getLiveIntegrationStatus: vi.fn(),
    checkIntegrationReadiness: vi.fn(),
  })
);

vi.mock("@/lib/integrations/live-status", () => ({ getLiveIntegrationStatus }));
vi.mock("@/lib/integrations/readiness", () => ({ checkIntegrationReadiness }));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  isGoogleDriveConfigured: () => false,
}));

const execution = { toolCallId: "catalog-test", messages: [] };

describe("agent connector catalogue", () => {
  it("distinguishes a workspace connection badge from evidence of provider operations", async () => {
    getLiveIntegrationStatus.mockImplementation(async (workspaceId) => ({
      connected: new Set(
        workspaceId === "workspace-a" ? ["github", "n8n", "vercel"] : []
      ),
      needsReconnect: new Set(workspaceId === "workspace-b" ? ["vercel"] : []),
    }));
    const first = await createIntegrationSetupTools(
      "workspace-a"
    ).listIntegrationCatalog.execute?.({}, execution);
    const second = await createIntegrationSetupTools(
      "workspace-b"
    ).listIntegrationCatalog.execute?.({}, execution);
    expect(first).toMatchObject({
      liveReadChecked: false,
      integrations: expect.arrayContaining(
        ["github", "n8n", "vercel"].map((id) =>
          expect.objectContaining({ id, connected: true })
        )
      ),
    });
    expect(second).toMatchObject({
      liveReadChecked: false,
      integrations: expect.arrayContaining([
        expect.objectContaining({
          id: "vercel",
          connected: false,
          needsReconnect: true,
        }),
      ]),
    });
    expect(checkIntegrationReadiness).not.toHaveBeenCalled();
  });

  it("routes setup, links and readiness through the canonical provider id", async () => {
    const tools = createIntegrationSetupTools("workspace-a");
    const input = { providerId: "  Git Hub  " };
    expect(
      await tools.getIntegrationPlaybook.execute?.(input, execution)
    ).toMatchObject({ providerId: "github" });
    expect(
      await tools.getIntegrationConnectLink.execute?.(input, execution)
    ).toMatchObject({ providerId: "github" });
    await tools.verifyIntegration.execute?.(input, execution);
    expect(checkIntegrationReadiness).toHaveBeenCalledWith(
      "workspace-a",
      "github",
      expect.any(Function)
    );
  });
});
