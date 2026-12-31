import { beforeEach, expect, it, vi } from "vitest";
import {
  limitMcpResponse,
  mcpInput,
  runRegisteredMcpRead,
} from "@/lib/mcp/client-adapter";

const mock = vi.hoisted(() => ({ fetch: vi.fn(), token: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch: mock.fetch }));
vi.mock("@/lib/integrations/ryze/api", () => ({
  RYZE_MCP_ENDPOINT: "https://mcp.example/rpc",
  getRyzeMcpAccessToken: mock.token,
}));

const phase = <T>(fn: () => Promise<T>) => fn();
const request = {
  action: "call" as const,
  serverId: "ryze",
  operation: "list_customers",
  arguments: {},
};
beforeEach(() => {
  vi.resetAllMocks();
  mock.token.mockImplementation(async (org) =>
    org === "workspace-a"
      ? { ok: true, token: "fixture-workspace-token" }
      : { ok: false, code: "not_connected" }
  );
  mock.fetch.mockImplementation(async (url, init, guard) => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    expect(url).toBe("https://mcp.example/rpc");
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    expect(guard).toEqual({ maxHops: 0 });
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer fixture-workspace-token"
    );
    if (init.method === "GET") {
      return new Response(null, { status: 405 });
    }
    if (init.method === "DELETE") {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      expect(new Headers(init.headers).get("mcp-session-id")).toBe(
        "fixture-session"
      );
      return new Response(null, { status: 204 });
    }
    const message = JSON.parse(String(init.body));
    let result: Record<string, unknown>;
    if (message.method === "initialize") {
      result = {
        protocolVersion: message.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "fixture", version: "1.0" },
      };
    } else if (message.method === "notifications/initialized") {
      return new Response(null, { status: 202 });
    } else if (message.method === "tools/list") {
      result = {
        tools: [
          "google_ads__listAccessibleCustomers",
          "unregistered_operation",
        ].map((name) => ({ name, inputSchema: { type: "object" } })),
      };
    } else if (message.method === "tools/call") {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      expect(message.params).toEqual({
        name: "google_ads__listAccessibleCustomers",
        arguments: {},
      });
      result = {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              resourceNames: ["customers/123456"],
              privateField: "not-exported",
            }),
          },
        ],
      };
    } else {
      throw new Error("Unexpected fixture request");
    }
    return Response.json(
      { jsonrpc: "2.0", id: message.id, result },
      {
        headers:
          message.method === "initialize"
            ? { "mcp-session-id": "fixture-session" }
            : {},
      }
    );
  });
});

it("discovers registry entries offline and lists only allowlisted live MCP tools", async () => {
  expect(
    await runRegisteredMcpRead("workspace-a", phase, { action: "discover" })
  ).toMatchObject({
    source: "registry",
    servers: [{ id: "ryze", reads: ["list_customers"] }],
  });
  expect(mock.fetch).not.toHaveBeenCalled();
  expect(
    await runRegisteredMcpRead("workspace-a", phase, {
      action: "list",
      serverId: "ryze",
    })
  ).toEqual({
    ok: true,
    source: "mcp",
    reads: ["list_customers"],
    truncated: false,
  });
});

it("runs the real SDK handshake and vetted read over a fake transport", async () => {
  expect(await runRegisteredMcpRead("workspace-a", phase, request)).toEqual({
    ok: true,
    source: "mcp",
    data: { customerIds: ["123456"], truncated: false },
  });
  expect(
    mock.fetch.mock.calls.filter(([, i]) =>
      String(i.body).includes("tools/call")
    )
  ).toHaveLength(1);
  expect(
    mock.fetch.mock.calls.filter(([, i]) => i.method === "DELETE")
  ).toHaveLength(1);
});

it("refuses an unknown server, unregistered tool, extra arguments and absent workspace credentials", async () => {
  expect(
    await runRegisteredMcpRead("workspace-a", phase, {
      ...request,
      serverId: "foreign",
    })
  ).toMatchObject({ ok: false });
  expect(
    await runRegisteredMcpRead("workspace-a", phase, {
      ...request,
      operation: "unregistered_operation",
    })
  ).toMatchObject({ ok: false });
  expect(
    await runRegisteredMcpRead("workspace-a", phase, {
      ...request,
      arguments: { extraField: "untrusted" },
    })
  ).toMatchObject({ ok: false });
  expect(
    await runRegisteredMcpRead("workspace-b", phase, request)
  ).toMatchObject({ ok: false, code: "not_connected" });
  expect(mock.fetch).not.toHaveBeenCalled();
  expect(
    mcpInput.safeParse({ ...request, url: "https://unregistered.example" })
      .success
  ).toBe(false);
});

it("bounds both declared and chunked provider reply sizes", async () => {
  expect(() =>
    limitMcpResponse(
      new Response("abcdef", { headers: { "content-length": "6" } }),
      5
    )
  ).toThrow("response_too_large");
  await expect(
    limitMcpResponse(new Response("abcdef"), 5).text()
  ).rejects.toThrow("response_too_large");
});
