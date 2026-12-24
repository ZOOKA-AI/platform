import type { z } from "zod";
import {
  type AgentBinding,
  assertBinding,
  type RouteScope,
} from "@/lib/ai/agent/route-scope";
// Transport must be supplied by the existing approved connector layer and use
// guardedFetch for external HTTP. No arbitrary URL or remote tool discovery exposed to chat.
export interface ApprovedMcpTransport {
  callRead(input: {
    serverId: string;
    toolName: string;
    input: unknown;
    signal: AbortSignal;
  }): Promise<unknown>;
}
export interface ApprovedRead<I, O> {
  scope: RouteScope;
  serverId: string;
  toolName: string;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  readOnly: true;
}
export async function callApprovedMcpRead<I, O>(
  config: ApprovedRead<I, O>,
  ctx: {
    binding: AgentBinding;
    reauthenticate: () => Promise<unknown>;
    transport: ApprovedMcpTransport;
  },
  raw: unknown
) {
  const b = assertBinding(ctx.binding, await ctx.reauthenticate());
  if (b.routeScope !== config.scope || config.readOnly !== true) {
    throw new Error("scope_mismatch");
  }
  const result = await ctx.transport.callRead({
    serverId: config.serverId,
    toolName: config.toolName,
    input: config.input.parse(raw),
    signal: AbortSignal.timeout(10_000),
  });
  assertBinding(b, await ctx.reauthenticate());
  return config.output.parse(result);
}
