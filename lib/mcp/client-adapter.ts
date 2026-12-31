import "server-only";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { IntegrationDbPhase } from "@/lib/integrations/db-phase";
import {
  getRyzeMcpAccessToken,
  RYZE_MCP_ENDPOINT,
} from "@/lib/integrations/ryze/api";
import { guardedFetch } from "@/lib/studio/outbound-guard";

interface ReadOperation {
  toolName: string;
  arguments: z.ZodType<Record<string, unknown>>;
  project: (payload: unknown) => unknown;
}
export interface RegisteredMcpServer {
  endpoint: string;
  token: (
    workspaceId: string,
    runDb: IntegrationDbPhase
  ) => Promise<
    | { ok: true; token: string }
    | {
        ok: false;
        code: "not_connected" | "reauthorization_required" | "mcp_unavailable";
      }
  >;
  reads: ReadonlyMap<string, ReadOperation>;
}

// Only reviewed server entries define destinations, credentials, native tools, input and output.
export type McpRegistry = ReadonlyMap<string, RegisteredMcpServer>;
export const platformMcpRegistry: McpRegistry = new Map([
  [
    "ryze",
    {
      endpoint: RYZE_MCP_ENDPOINT,
      token: getRyzeMcpAccessToken,
      reads: new Map([
        [
          "list_customers",
          {
            toolName: "google_ads__listAccessibleCustomers",
            arguments: z.object({}).strict(),
            project: (raw: unknown) => {
              const data = z
                .object({
                  resourceNames: z.array(
                    z.string().regex(/^customers\/[0-9]+$/)
                  ),
                })
                .parse(raw);
              return {
                customerIds: data.resourceNames
                  .slice(0, 25)
                  .map((name) => name.slice(10)),
                truncated: data.resourceNames.length > 25,
              };
            },
          },
        ],
      ]),
    },
  ],
]);

export const mcpInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("discover") }).strict(),
  z
    .object({ action: z.literal("list"), serverId: z.string().min(1).max(64) })
    .strict(),
  z
    .object({
      action: z.literal("call"),
      serverId: z.string().min(1).max(64),
      operation: z.string().min(1).max(64),
      arguments: z.record(z.string().max(64), z.unknown()).optional(),
    })
    .strict(),
]);

/** Bound both chunked and fixed-length responses. MCP may stream newline-delimited SSE. */
export function limitMcpResponse(response: Response, limit: number): Response {
  if (!response.body) {
    return response;
  }
  if (Number(response.headers.get("content-length")) > limit) {
    response.body.cancel().catch(() => undefined);
    throw new Error("response_too_large");
  }
  let bytes = 0;
  const bounded = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > limit) {
          throw new Error("response_too_large");
        }
        controller.enqueue(chunk);
      },
    })
  );
  return new Response(bounded, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export async function runRegisteredMcpRead(
  workspaceId: string,
  runDb: IntegrationDbPhase,
  input: z.infer<typeof mcpInput>,
  signal?: AbortSignal,
  servers: McpRegistry = platformMcpRegistry
) {
  if (input.action === "discover") {
    return {
      ok: true,
      source: "registry",
      servers: [...servers].map(([id, server]) => ({
        id,
        reads: [...server.reads.keys()],
      })),
    };
  }
  const server = servers.get(input.serverId);
  if (!server) {
    return { ok: false, code: "unknown_server" };
  }
  const op =
    input.action === "call" ? server.reads.get(input.operation) : undefined;
  const args =
    op && input.action === "call"
      ? op.arguments.safeParse(input.arguments ?? {})
      : undefined;
  if (input.action === "call" && (!op || !args?.success)) {
    return { ok: false, code: "operation_not_allowed" };
  }

  const deadline = AbortSignal.timeout(20_000);
  const abort = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const client = new Client({ name: "zooka-workspace-agent", version: "1.0" });
  let transport: StreamableHTTPClientTransport | undefined;
  try {
    const credential = await server.token(workspaceId, runDb);
    if (!credential.ok) {
      return credential;
    }
    transport = new StreamableHTTPClientTransport(new URL(server.endpoint), {
      requestInit: { headers: { authorization: `Bearer ${credential.token}` } },
      reconnectionOptions: {
        initialReconnectionDelay: 100,
        maxReconnectionDelay: 100,
        reconnectionDelayGrowFactor: 1,
        maxRetries: 0,
      },
      fetch: async (url, init) => {
        const target = url instanceof Request ? url.url : String(url);
        if (target !== server.endpoint) {
          throw new Error("unregistered_destination");
        }
        const response = await guardedFetch(
          target,
          {
            ...init,
            cache: "no-store",
            signal: init?.signal
              ? AbortSignal.any([abort, init.signal])
              : abort,
          },
          { maxHops: 0 }
        );
        return limitMcpResponse(response, 256 * 1024);
      },
    });
    await client.connect(transport, { signal: abort, timeout: 20_000 });
    if (input.action === "list") {
      const result = await client.listTools(
        {},
        { signal: abort, timeout: 10_000 }
      );
      const available = new Set(result.tools.map((tool) => tool.name));
      return {
        ok: true,
        source: "mcp",
        reads: [...server.reads]
          .filter(([, read]) => available.has(read.toolName))
          .map(([id]) => id),
        truncated: Boolean(result.nextCursor),
      };
    }
    if (!op || !args?.success) {
      return { ok: false, code: "operation_not_allowed" };
    }
    const result = await client.callTool(
      { name: op.toolName, arguments: args.data },
      undefined,
      { signal: abort, timeout: 10_000 }
    );
    if (result.isError) {
      return { ok: false, code: "provider_error" };
    }
    const text =
      Array.isArray(result.content) &&
      result.content.find((item) => item.type === "text")?.text;
    const raw =
      result.structuredContent ??
      (typeof text === "string" ? JSON.parse(text) : undefined);
    return { ok: true, source: "mcp", data: op.project(raw) };
  } catch {
    return {
      ok: false,
      code: abort.aborted ? "interrupted" : "mcp_unavailable",
    };
  } finally {
    if (transport?.sessionId) {
      await transport.terminateSession().catch(() => undefined);
    }
    await client.close().catch(() => undefined);
  }
}
