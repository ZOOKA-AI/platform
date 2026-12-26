import { createHash } from "node:crypto";
import { readRequestBody } from "@modelcontextprotocol/sdk/server/requestBody.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { touchMcpKey, verifyMcpKey } from "@/lib/db/mcp-keys";
import { buildZookaMcpServer } from "@/lib/mcp/server";

/**
 * نقطة MCP العامة. المصادقة بمفتاح المساحة (Bearer) لا بجلسة المتصفح،
 * لأن عميل MCP ليس متصفحاً. بلا مفتاح صحيح لا يُنفَّذ أي أداة.
 */

function jsonError(status: number, error: string, extra?: HeadersInit) {
  return new Response(JSON.stringify({ error }), {
    headers: { "Content-Type": "application/json", ...extra },
    status,
  });
}

export async function POST(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : "";

  if (!token) {
    return jsonError(401, "missing_bearer_token", {
      "WWW-Authenticate": 'Bearer realm="ZOOKA-AI MCP"',
    });
  }

  const key = await verifyMcpKey(token);
  if (!key) {
    return jsonError(401, "invalid_api_key", {
      "WWW-Authenticate": 'Bearer realm="ZOOKA-AI MCP", error="invalid_token"',
    });
  }

  // MCP request ids are session-local and can recur on every connection.
  // Only an explicit retry identifier may suppress a separate paid call.
  const retryId = request.headers.get("idempotency-key");
  if (retryId !== null && !/^[A-Za-z0-9_.:-]{1,128}$/.test(retryId)) {
    return jsonError(400, "invalid_idempotency_key");
  }
  let parsedBody: unknown;
  if (retryId) {
    try {
      const body = await readRequestBody(request);
      if (body.tooLarge) {
        return jsonError(413, "request_too_large");
      }
      parsedBody = JSON.parse(body.text);
    } catch {
      return jsonError(400, "invalid_json");
    }
    // One key covers one operation. Reject the whole batch before dispatch.
    if (Array.isArray(parsedBody)) {
      return jsonError(400, "idempotency_requires_single_operation");
    }
  }
  const usageKey = retryId
    ? `usage:mcp:${createHash("sha256")
        .update(JSON.stringify([key.organizationId, key.keyId, retryId]))
        .digest("hex")}`
    : undefined;
  touchMcpKey(key.keyId);

  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
    sessionIdGenerator: undefined,
  });
  const server = buildZookaMcpServer({
    organizationId: key.organizationId,
    usageKey,
    userId: key.userId,
  });

  await server.connect(transport);
  return transport.handleRequest(request, { parsedBody });
}

export function GET() {
  return jsonError(405, "method_not_allowed", { Allow: "POST" });
}

export function DELETE() {
  return jsonError(405, "method_not_allowed", { Allow: "POST" });
}
