import { NextResponse } from "next/server";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { validateN8nCredentials } from "@/lib/integrations/n8n/server";
import {
  deleteN8nCredentials,
  getN8nCredentials,
  normalizeN8nBaseUrl,
  saveN8nCredentials,
} from "@/lib/integrations/n8n/store";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";

export async function GET() {
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const runDb = integrationDbPhases({
    organizationId: context.organizationId,
    userId: context.user.id,
  });
  const credentials = await runDb(() =>
    getN8nCredentials(context.organizationId, context.user.id)
  );
  return NextResponse.json(
    {
      connected: credentials !== null,
      baseUrl: credentials?.baseUrl ?? null,
    },
    { headers: { "cache-control": "no-store" } }
  );
}

export async function POST(request: Request) {
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const runDb = integrationDbPhases({
    organizationId: context.organizationId,
    userId: context.user.id,
  });
  const entitlements = await getWorkspaceEntitlements(
    context.organizationId,
    runDb
  );
  if (!entitlements.canConnectIntegrations) {
    return NextResponse.json({ error: "upgrade_required" }, { status: 402 });
  }

  const body = (await request.json().catch(() => null)) as {
    baseUrl?: unknown;
    apiKey?: unknown;
  } | null;
  const baseUrl = normalizeN8nBaseUrl(
    typeof body?.baseUrl === "string" ? body.baseUrl : ""
  );
  const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
  if (!baseUrl || apiKey.length < 20) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const validation = await validateN8nCredentials(baseUrl, apiKey);
  if (!validation.ok) {
    return NextResponse.json(
      { error: validation.error ?? "invalid" },
      { status: 400 }
    );
  }

  const saved = await runDb(() =>
    saveN8nCredentials(
      context.organizationId,
      {
        baseUrl,
        apiKey,
      },
      context.user.id
    )
  );
  if (!saved) {
    return NextResponse.json(
      { error: "encryption_unavailable" },
      { status: 500 }
    );
  }
  return NextResponse.json({
    connected: true,
    baseUrl,
    workflowCount: validation.workflowCount ?? 0,
  });
}

export async function DELETE() {
  const context = await requireWorkspaceRole("member");
  if (!context || context.user.type !== "regular") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const runDb = integrationDbPhases({
    organizationId: context.organizationId,
    userId: context.user.id,
  });
  const disconnected = await runDb(() =>
    deleteN8nCredentials(context.organizationId, context.user.id)
  ).catch(() => false);
  if (!disconnected) {
    return NextResponse.json({ error: "disconnect_failed" }, { status: 503 });
  }
  return NextResponse.json({ connected: false });
}
