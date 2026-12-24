import { NextResponse } from "next/server";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  Base44AgentError,
  isBase44AgentConfigured,
  sendBase44Message,
} from "@/lib/base44/agent";
import {
  ensureBase44Session,
  getBase44UsageThisMonth,
  recordBase44Turn,
} from "@/lib/base44/store";
import {
  getWorkspaceBilling,
  reserveWorkspaceUsage,
  settleWorkspaceUsageReservation,
  type UsageReservation,
} from "@/lib/db/queries";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import { requestIdFrom } from "@/lib/http/request-id";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { getQuotaStatus } from "@/lib/saas/quota-utils";

const MAX_MESSAGE_LENGTH = 4000;

/**
 * Safety gate: the platform key behind this route carries the agent's full
 * authority. Until a dedicated, tool-limited agent key exists, only workspace
 * owners and admins may reach it; set BASE44_AGENT_ALLOW_ALL=true to open it
 * to every member of the workspace.
 */
function isAgentAccessAllowed(role: string) {
  if (process.env.BASE44_AGENT_ALLOW_ALL === "true") {
    return true;
  }
  return role === "owner" || role === "admin";
}

async function GETImpl() {
  const context = await getWorkspaceContext();
  if (!context) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const [entitlements, billing, metering] = await Promise.all([
    getWorkspaceEntitlements(context.organizationId),
    getWorkspaceBilling(context.organizationId),
    getBase44UsageThisMonth(context.user.id),
  ]);

  return NextResponse.json({
    configured: isBase44AgentConfigured(),
    plan: entitlements.plan,
    canUseAgent: entitlements.canUseAgentMode,
    usage: {
      turns: metering.turns,
      credits: metering.credits,
      messagesUsed: billing.usage.messages,
      messagesLimit: entitlements.messagesLimit,
      agentRunsRemaining: entitlements.agentRunsRemaining,
    },
  });
}

async function POSTImpl(request: Request): Promise<Response> {
  const context = await getWorkspaceContext();
  if (!context) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const inWorkspace = <T>(work: () => Promise<T>) =>
    runInTenantPhase(
      { organizationId: context.organizationId, userId: context.user.id },
      work
    );

  let message = "";
  try {
    const body = (await request.json()) as { message?: unknown };
    message = typeof body.message === "string" ? body.message.trim() : "";
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  if (!message) {
    return NextResponse.json({ error: "empty_message" }, { status: 400 });
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json({ error: "message_too_long" }, { status: 400 });
  }

  if (!isAgentAccessAllowed(context.role)) {
    return NextResponse.json({ error: "role_required" }, { status: 403 });
  }

  const entitlements = await getWorkspaceEntitlements(
    context.organizationId,
    inWorkspace
  );
  const agentRunsLimit = getQuotaStatus(
    entitlements.plan,
    "agent_run",
    0
  ).limit;

  // Entitlements already resolve active subscriptions and grants to their
  // effective plan. canUseAgentMode also includes remaining allowance, so use
  // the plan for eligibility and let the atomic reservation check exhaustion.
  if (agentRunsLimit <= 0) {
    return NextResponse.json(
      {
        error: "plan_required",
        plan: entitlements.plan,
        agentRunsRemaining: entitlements.agentRunsRemaining,
      },
      { status: 402 }
    );
  }

  let messageReservation: UsageReservation | null = null;
  let agentReservation: UsageReservation | null = null;
  let answered = false;

  try {
    // Both counters belong to one admission. Commit them together before
    // opening a provider conversation; a failure between them rolls both back.
    const admission = await inWorkspace(async () => {
      const message = await reserveWorkspaceUsage({
        organizationId: context.organizationId,
        userId: context.user.id,
        event: "chat_message",
        limit: entitlements.messagesLimit,
      });
      if (!message.allowed) {
        return {
          allowed: false as const,
          response: NextResponse.json(
            {
              error: "quota_exhausted",
              used: message.used,
              limit: entitlements.messagesLimit,
            },
            { status: 402 }
          ),
        };
      }
      const agent = await reserveWorkspaceUsage({
        organizationId: context.organizationId,
        userId: context.user.id,
        event: "agent_run",
        limit: agentRunsLimit,
      });
      if (!agent.allowed) {
        await settleWorkspaceUsageReservation({
          organizationId: context.organizationId,
          reservationId: message.reservationId,
          outcome: "void",
        });
        return {
          allowed: false as const,
          response: NextResponse.json(
            {
              error: "quota_exhausted",
              feature: "agent_run",
              used: agent.used,
              limit: agentRunsLimit,
            },
            { status: 402 }
          ),
        };
      }
      return {
        allowed: true as const,
        reservations: [message, agent] as const,
      };
    });
    if (!admission.allowed) {
      return admission.response;
    }
    [messageReservation, agentReservation] = admission.reservations;

    const session = await ensureBase44Session({
      userId: context.user.id,
      organizationId: context.organizationId,
    });

    const reply = await sendBase44Message({
      conversationId: session.conversationId,
      content: message,
    });
    if (typeof reply.content !== "string" || !reply.content.trim()) {
      throw new Base44AgentError("Base44 returned no answer", 502);
    }

    const [metering, billing] = await inWorkspace(async () => {
      await recordBase44Turn({
        userId: context.user.id,
        organizationId: context.organizationId,
        creditsCharged: reply.usage.creditsCharged,
      });
      return Promise.all([
        getBase44UsageThisMonth(context.user.id),
        getWorkspaceBilling(context.organizationId),
      ]);
    });

    const response = NextResponse.json({
      reply: reply.content,
      usage: reply.usage,
      metering: { turns: metering.turns, credits: metering.credits },
      quota: {
        messagesUsed: billing.usage.messages,
        messagesLimit: entitlements.messagesLimit,
      },
    });
    answered = true;
    return response;
  } catch (error) {
    if (error instanceof Base44AgentError) {
      // The message can carry upstream response text and the names of the
      // server's configuration variables, so it goes to the log, not the client.
      const requestId = requestIdFrom(request.headers);
      console.error(
        JSON.stringify({
          route: "/api/base44/agent",
          requestId,
          status: error.status,
          message: error.message,
        })
      );
      return NextResponse.json(
        { error: "base44_error", requestId },
        { status: error.status === 401 ? 502 : error.status }
      );
    }
    console.error("base44 agent call failed", error);
    return NextResponse.json({ error: "base44_error" }, { status: 502 });
  } finally {
    // A refusal or failed response releases any partial or complete reservation.
    // Try both settlements even if one fails, preserving the original response
    // while recording the accounting failure for repair.
    const outcome = answered ? "keep" : "void";
    for (const reservation of [messageReservation, agentReservation]) {
      if (!reservation?.allowed) {
        continue;
      }
      try {
        await inWorkspace(() =>
          settleWorkspaceUsageReservation({
            organizationId: context.organizationId,
            reservationId: reservation.reservationId,
            outcome,
          })
        );
      } catch (error) {
        console.error("Failed to settle Base44 usage reservation", {
          organizationId: context.organizationId,
          reservationId: reservation.reservationId,
          outcome,
          errorName: error instanceof Error ? error.name : "unknown",
        });
      }
    }
  }
}

// Reads use one scope. POST commits each DB phase before external provider I/O.
export const GET = withRequestTenantHandler(GETImpl);
export const POST = POSTImpl;
