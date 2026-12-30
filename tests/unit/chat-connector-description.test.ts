import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveWorkspaceCredential } from "@/lib/agents/worker-credentials";
import { createConnectorTools } from "@/lib/ai/tools/connectors";
import { runConnectorOperation } from "@/lib/integrations/connectors/execute";
import { probeIntegration } from "@/lib/integrations/connectors/probe";
import { requireTestValue } from "@/tests/helpers/require-test-value";
import { requireTestMethod } from "./require-test-fixture";

vi.mock("@/lib/agents/worker-credentials", () => ({
  resolveWorkspaceCredential: vi.fn(),
}));
vi.mock("@/lib/integrations/connectors/execute", () => ({
  runConnectorOperation: vi.fn(),
}));
vi.mock("@/lib/integrations/connectors/probe", () => ({
  probeIntegration: vi.fn(),
}));

const chatTools = createConnectorTools("workspace-a", "user-a");
const options = { toolCallId: "describe", messages: [] };

afterEach(({ expect }) => {
  expect(resolveWorkspaceCredential).not.toHaveBeenCalled();
  expect(runConnectorOperation).not.toHaveBeenCalled();
  expect(probeIntegration).not.toHaveBeenCalled();
});

describe("chat connector descriptions", () => {
  it("preserves the originating chat in a connector setup link", async () => {
    const tools = createConnectorTools("workspace-a", "user-a", {
      chatId: "synthetic-chat",
    });
    const result = await requireTestValue(tools.describeConnector.execute)(
      { providerId: "n8n" },
      options
    );
    expect(result).toMatchObject({
      connectUrl:
        "/settings/integrations?advanced=n8n&returnTo=%2Fchat%2Fsynthetic-chat#connector-settings",
      authenticationVerified: false,
    });
  });

  it.each([
    {
      providerId: "github",
      alias: "جيت هاب",
      label: "GitHub",
      readTool: "listGitHubRepos",
    },
    {
      providerId: "n8n",
      alias: "أتمتة n8n",
      label: "n8n Automation",
      readTool: "listN8nWorkflows",
    },
    {
      providerId: "vercel",
      alias: "فيرسيل",
      label: "Vercel",
      readTool: "listVercelProjects",
    },
  ])(
    "describes $providerId and its alias with real read tools but no live proof",
    async (testCase) => {
      const { providerId, alias, label, readTool } = testCase;
      const direct = await requireTestMethod(
        chatTools.describeConnector,
        "execute"
      )({ providerId }, options);
      const viaAlias = await requireTestMethod(
        chatTools.describeConnector,
        "execute"
      )({ providerId: alias }, options);

      expect(viaAlias).toEqual(direct);
      expect(direct).toMatchObject({
        ok: true,
        providerId,
        label,
        connectUrl: `/settings/integrations?advanced=${providerId}#connector-settings`,
        authenticationVerified: false,
        readOperationsVerified: false,
        writeOperationsVerified: false,
        verificationTool: "testConnectorConnection",
        readOperations: expect.arrayContaining([
          { id: readTool, tool: readTool },
        ]),
      });
      expect(direct).not.toMatchObject({
        readOperations: expect.arrayContaining([
          { id: "testConnectorConnection", tool: "testConnectorConnection" },
        ]),
      });
      expect(direct).not.toHaveProperty("state");
      const route = await requireTestMethod(
        chatTools.runConnectorRead,
        "execute"
      )({ providerId: alias, operationId: "list" }, options);
      expect(route).toMatchObject({
        ok: false,
        code: "use_dedicated_tool",
        tools: expect.arrayContaining([readTool]),
      });
    }
  );

  it("keeps declarative read operations on their existing executor", async () => {
    const result = await requireTestMethod(
      chatTools.describeConnector,
      "execute"
    )({ providerId: " Slack " }, options);
    expect(result).toMatchObject({
      ok: true,
      providerId: "slack",
      authenticationVerified: false,
      readOperations: expect.arrayContaining([
        expect.objectContaining({
          id: "list_channels",
          tool: "runConnectorRead",
        }),
      ]),
    });
  });

  it.each(["constructor", "unknown-private-input"])(
    "handles unknown ids safely (%s)",
    async (providerId) => {
      const result = await requireTestMethod(
        chatTools.describeConnector,
        "execute"
      )({ providerId }, options);
      expect(result).toMatchObject({
        ok: false,
        code: "unknown_provider",
        available: expect.arrayContaining(["github", "n8n", "vercel", "slack"]),
      });
      expect(JSON.stringify(result)).not.toContain(providerId);
      expect(result).not.toHaveProperty("connectUrl");
    }
  );
});
