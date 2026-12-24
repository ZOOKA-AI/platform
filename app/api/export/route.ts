import { json, unauthorized } from "@/lib/agents/auth";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { renderExport } from "@/lib/export";
import { type ExportDocument, isExportFormat } from "@/lib/export/types";

const MAX_BODY_BYTES = 2 * 1024 * 1024;

const LIMIT_ERRORS = new Set([
  "export_too_many_blocks",
  "export_too_many_rows",
  "export_too_many_columns",
  "export_text_too_long",
]);

async function POSTHandler(request: Request) {
  const workspace = await getWorkspaceContext();
  if (!workspace) {
    return unauthorized();
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return json({ error: "payload_too_large" }, 413);
  }

  let payload: { format?: unknown; document?: unknown };
  try {
    payload = JSON.parse(raw) as { format?: unknown; document?: unknown };
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  if (!isExportFormat(payload.format)) {
    return json(
      { error: "unsupported_format", supported: ["docx", "pdf", "xlsx"] },
      400
    );
  }
  if (!payload.document || typeof payload.document !== "object") {
    return json({ error: "document_required" }, 400);
  }

  try {
    const rendered = await renderExport(
      payload.format,
      payload.document as ExportDocument
    );
    return new Response(new Uint8Array(rendered.buffer), {
      status: 200,
      headers: {
        "content-type": rendered.contentType,
        "content-length": String(rendered.buffer.byteLength),
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(rendered.filename)}`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "export_failed";
    const status = LIMIT_ERRORS.has(reason) ? 413 : 400;
    return json({ error: reason }, status);
  }
}

export const POST = withRequestTenantHandler(POSTHandler);
