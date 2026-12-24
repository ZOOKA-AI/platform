import {
  groundedMessage,
  needsWebSearch,
  searchQueryFor,
  type WebSource,
} from "@/lib/agent/web-grounding";
import {
  createExportDocument,
  exportDocumentInput,
} from "@/lib/ai/tools/export-document";
import { searchTavily } from "@/lib/ai/tools/web-search";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  agentExportKeyPattern,
  withAgentExportReplay,
} from "@/lib/db/agent-export-replay";
import {
  appendAgentMessage,
  getAgentHistory,
  reserveWorkspaceUsage,
  settleWorkspaceUsageReservation,
} from "@/lib/db/queries";
import { tenantScopeEnabled } from "@/lib/db/tenant";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import { ChatbotError } from "@/lib/errors";
import { awardFirstTask } from "@/lib/growth/referrals";
import { isPlatformStopped } from "@/lib/platform/emergency-stop";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { workspacePlans } from "@/lib/saas/plans";
import { checkQuota, recordUsage } from "@/lib/saas/quota";

/**
 * Server-side bridge to the private n8n agent (the "brain").
 *
 * The shared secret never reaches the browser: only this route calls the
 * webhook, and it scopes every request to the signed-in user AND their
 * workspace, so two customers can never share agent memory.
 *
 * Requires AGENT_WEBHOOK_KEY (and optionally AGENT_WEBHOOK_URL) in the
 * server environment; Preview may override both with AGENT_WEBHOOK_*_PREVIEW.
 * server environment. The route fails closed with 503 when unset.
 */
export const maxDuration = 60;

/**
 * Preview acceptance must never reach the production agent webhook. The
 *_PREVIEW variables exist only on the Preview scope, so a preview deployment
 * falls back to an isolated test webhook instead of the live agent, and the
 * production secret types are never widened by adding a Preview target.
 */
const WEBHOOK_URL =
  process.env.AGENT_WEBHOOK_URL_PREVIEW ??
  process.env.AGENT_WEBHOOK_URL ??
  "https://helmyharoon817979.n8n-wsk.com/webhook/zooka-agent";

const WEBHOOK_KEY =
  process.env.AGENT_WEBHOOK_KEY_PREVIEW ??
  process.env.AGENT_WEBHOOK_KEY ??
  process.env.SOLAS_AGENT_KEY ??
  "";

interface AgentResponse {
  ok?: boolean;
  reply?: string;
  steps?: number;
  error?: string;
}

async function POSTImpl(request: Request) {
  const context = await getWorkspaceContext();
  if (tenantScopeEnabled() && !context?.user?.organizationId) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!context) {
    return new ChatbotError("unauthorized:chat").toResponse();
  }

  // The emergency stop has to stop something, or the command center button is theatre. Checked
  // before any model call or spend, and the reason travels to the caller so the UI can say why.
  const stop = await isPlatformStopped();
  if (stop.stopped) {
    return Response.json(
      { error: "platform_paused", reason: stop.state.reason ?? null },
      { status: 503, headers: { "cache-control": "no-store" } }
    );
  }

  if (!WEBHOOK_KEY) {
    return Response.json(
      { error: "agent_not_configured" },
      { status: 503, headers: { "cache-control": "no-store" } }
    );
  }

  let payload: { message?: unknown; exportFormat?: unknown };
  try {
    const incoming: unknown = await request.json();
    if (
      typeof incoming !== "object" ||
      incoming === null ||
      Array.isArray(incoming)
    ) {
      throw new Error("invalid_agent_request");
    }
    payload = incoming;
  } catch {
    return new ChatbotError("bad_request:api").toResponse();
  }

  const message =
    typeof payload.message === "string" ? payload.message.trim() : "";
  if (!message || message.length > 2000) {
    return new ChatbotError("bad_request:api").toResponse();
  }

  const { exportFormat } = payload;
  if (
    exportFormat !== undefined &&
    exportFormat !== "pdf" &&
    exportFormat !== "docx" &&
    exportFormat !== "xlsx"
  ) {
    return new ChatbotError("bad_request:api").toResponse();
  }

  const key = request.headers.get("idempotency-key");
  if (exportFormat && key !== null) {
    if (!agentExportKeyPattern.test(key)) {
      return new ChatbotError("bad_request:api").toResponse();
    }
    return withAgentExportReplay(
      {
        organizationId: context.organizationId,
        userId: context.user.id,
        key,
        message,
        format: exportFormat,
      },
      (markExternalWorkStarted) =>
        executeAgent(context, message, exportFormat, markExternalWorkStarted)
    );
  }
  return executeAgent(context, message, exportFormat);
}

async function executeAgent(
  context: NonNullable<Awaited<ReturnType<typeof getWorkspaceContext>>>,
  message: string,
  exportFormat?: "pdf" | "docx" | "xlsx",
  markExternalWorkStarted?: () => void
) {
  // Same entitlement source as the usage and billing pages.
  const phase = <T>(work: () => Promise<T>) =>
    runInTenantPhase(
      { organizationId: context.organizationId, userId: context.user.id },
      work
    );
  const entitlements = await getWorkspaceEntitlements(
    context.organizationId,
    phase
  );
  const plan = entitlements.plan;
  const limit = (workspacePlans[plan] ?? workspacePlans.free).monthlyAgentRuns;
  const reservation = await phase(() =>
    reserveWorkspaceUsage({
      organizationId: context.organizationId,
      userId: context.user.id,
      event: "agent_run",
      limit,
    })
  );

  // Atomic quota (#331): the monthly agent-run check and the UsageEvent it
  // counts are written in one transaction under a per-workspace, per-feature
  // lock, before any work (search, history, upstream call). The previous
  // check-then-record let concurrent requests read the same total and all
  // pass. The reserved row IS this run's recorded unit, so the success path
  // below must never record it a second time.
  // The admission phase has committed before search or the n8n request starts.

  if (!reservation.allowed) {
    return Response.json(
      {
        error: "plan_limit_reached",
        plan,
        limit,
        used: reservation.used,
        upgrade: "/workspace/billing",
      },
      { status: 429, headers: { "cache-control": "no-store" } }
    );
  }

  const reservationId = reservation.reservationId;

  // A run that fails before it delivers an answer has never been billed, so
  // the reserved unit is voided rather than kept. The answer the caller needs
  // still wins, but a failed void leaves a unit charged that should not be, so
  // it is recorded instead of hidden (#331).
  const releaseReservation = async () => {
    try {
      await phase(() =>
        settleWorkspaceUsageReservation({
          reservationId,
          organizationId: context.organizationId,
          outcome: "void",
        })
      );
    } catch (error) {
      console.error("Failed to void agent-run reservation", {
        reservationId,
        organizationId: context.organizationId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  if (exportFormat && !entitlements.canUseAgentMode) {
    await releaseReservation();
    return Response.json(
      { error: "export_upgrade_required" },
      { status: 403, headers: { "cache-control": "no-store" } }
    );
  }

  // The n8n agent has no search tool, so fresh information is fetched here
  // and passed in as untrusted context. Search failures never block the task.
  let sources: WebSource[] = [];
  if (process.env.TAVILY_API_KEY && needsWebSearch(message)) {
    const quota = await checkQuota(
      context.user.id,
      "web_search",
      context.organizationId,
      phase
    ).catch(() => ({ allowed: false }));
    if (quota.allowed) {
      try {
        markExternalWorkStarted?.();
        sources = await searchTavily(searchQueryFor(message));
        await phase(() =>
          recordUsage(context.user.id, "web_search", context.organizationId)
        );
      } catch {
        sources = [];
      }
    }
  }

  // One memory lane per member inside their own workspace.
  const agentUserId = `${context.organizationId}:${context.user.id}`;

  // Conversation memory lives in Postgres, so it survives n8n rebuilds.
  const history = await phase(() =>
    getAgentHistory(context.organizationId, agentUserId, 10)
  ).catch(() => []);

  let upstream: Response;
  try {
    markExternalWorkStarted?.();
    upstream = await fetch(WEBHOOK_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-solas-key": WEBHOOK_KEY,
      },
      body: JSON.stringify({
        userId: agentUserId,
        message: groundedMessage(
          exportFormat
            ? `${message}\n\nPrepare the actual document content in the user's language. Return only a JSON object with title, optional direction (rtl or ltr), and blocks. Use blocks with types heading (text), paragraph (text), bullets (items), or table (headers and rows of strings). For spreadsheets use a table. Do not generate a download URL.`
            : message,
          sources
        ),
        history,
      }),
      signal: AbortSignal.timeout(50_000),
      cache: "no-store",
    });
  } catch {
    await releaseReservation();
    return Response.json(
      { error: "agent_unreachable" },
      { status: 502, headers: { "cache-control": "no-store" } }
    );
  }

  if (!upstream.ok) {
    await releaseReservation();
    return Response.json(
      { error: "agent_error", status: upstream.status },
      { status: 502, headers: { "cache-control": "no-store" } }
    );
  }

  let data: AgentResponse;
  try {
    const incoming: unknown = await upstream.json();
    if (
      typeof incoming !== "object" ||
      incoming === null ||
      Array.isArray(incoming)
    ) {
      throw new Error("invalid_agent_response");
    }
    data = incoming;
  } catch {
    await releaseReservation();
    return Response.json(
      { error: "agent_bad_response" },
      { status: 502, headers: { "cache-control": "no-store" } }
    );
  }

  let reply = typeof data.reply === "string" ? data.reply.trim() : "";
  if (!reply) {
    await releaseReservation();
    return Response.json(
      { error: "agent_empty_reply" },
      { status: 502, headers: { "cache-control": "no-store" } }
    );
  }

  if (exportFormat) {
    try {
      const json = reply.replace(
        /^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi,
        ""
      );
      const value: unknown = JSON.parse(json);
      const document = exportDocumentInput.parse({
        ...(typeof value === "object" && value !== null ? value : {}),
        format: exportFormat,
      });
      const result = await createExportDocument({
        organizationId: context.organizationId,
        userId: context.user.id,
        authorizedAgentRun: true,
      }).execute?.(document, { toolCallId: "agent-export", messages: [] });

      if (
        !result ||
        typeof result !== "object" ||
        !("path" in result) ||
        !result.path
      ) {
        throw new Error("agent_export_failed");
      }
      reply = `[تنزيل ${exportFormat.toUpperCase()}](${result.path})`;
    } catch {
      await releaseReservation();
      return Response.json(
        { error: "agent_export_failed" },
        { status: 502, headers: { "cache-control": "no-store" } }
      );
    }
  }

  try {
    await phase(async () => {
      await appendAgentMessage({
        organizationId: context.organizationId,
        userId: context.user.id,
        conversationKey: agentUserId,
        role: "user",
        content: message,
      });
      await appendAgentMessage({
        organizationId: context.organizationId,
        userId: context.user.id,
        conversationKey: agentUserId,
        role: "assistant",
        content: reply,
      });
    });
  } catch {
    // Memory writes must never lose an answer that was already produced.
  }

  await awardFirstTask({
    userId: context.user.id,
    organizationId: context.organizationId,
  }).catch(() => undefined);

  // The unit was already reserved before the upstream call; recording it here
  // as well would bill the run twice.

  return Response.json(
    {
      reply,
      steps: data.steps ?? 1,
      sources: sources.map(({ title, url }) => ({ title, url })),
      plan,
      limit,
      used: reservation.used + 1,
    },
    { headers: { "cache-control": "no-store" } }
  );
}

// Each DB phase commits before external work begins. Identity comes from the session above.
export const POST = POSTImpl;
