import { z } from "zod";

import {
  badRequest,
  callerOrganizationId,
  canManage,
  forbidden,
  json,
  resolveCaller,
  unauthorized,
} from "@/lib/agents/auth";
import { withCommanderTenant } from "@/lib/agents/commander-scope";
import { runScheduler, schedulerConfig } from "@/lib/agents/scheduler";
import { validateJson } from "@/lib/validation/api";

export const maxDuration = 60;
// Allow time for authentication, queue reads, settlement and releasing the lock.
const dispatchBudgetMs = maxDuration * 1000 - 10_000;

/**
 * Run this workspace's queued work, now, on the owner's request.
 *
 * The queue had no executor: an action created a real task and the row sat in `pending` for
 * ever, because the only caller of the worker was an agent holding a key, and the scheduling
 * pass had no trigger. This is the smallest honest answer — the owner, in their own workspace,
 * runs a bounded number of their own tasks and sees what the worker actually did.
 *
 * Scoped three ways: the workspace comes from the session and never from the body, the pass is
 * limited to that workspace, and the batch is capped, so one press cannot drain a large queue
 * or reach another tenant's tasks.
 */

const bodySchema = z
  .object({
    displayedOrganizationId: z.string().min(1).max(200).optional(),
    limit: z.number().int().min(1).max(3).optional(),
  })
  .strict();

async function POSTHandler(request: Request) {
  const caller = await resolveCaller(request);
  if (!caller) {
    return unauthorized();
  }
  if (!canManage(caller)) {
    return forbidden("owner_or_admin_required");
  }

  const parsed = await validateJson(request, bodySchema);
  if (!parsed.ok) {
    return badRequest(parsed.reason);
  }

  const organizationId = callerOrganizationId(caller);
  if (!organizationId?.trim()) {
    return forbidden("workspace_required");
  }

  if (parsed.data.displayedOrganizationId !== organizationId) {
    return json(
      {
        error: "workspace_selection_changed",
        reason: "workspace_selection_changed",
      },
      409
    );
  }

  // A manual request may shrink one batch. Admission still uses the server's
  // concurrency limits and accounts for other work already in progress.
  const config = schedulerConfig();
  const limit = Math.min(
    parsed.data.limit ?? 1,
    config.batchSize,
    config.perOrganizationLimit,
    config.globalLimit
  );
  if (!Number.isSafeInteger(limit) || limit < 1) {
    return json({ error: "scheduler_unavailable" }, 503);
  }

  const result = await runScheduler(
    {
      organizationId,
      viewerUserId: caller.userId,
      batchSize: limit,
      dispatchTimeoutMs:
        config.dispatchTimeoutMs > 0
          ? Math.min(config.dispatchTimeoutMs, dispatchBudgetMs)
          : dispatchBudgetMs,
    },
    caller.userId
  );

  return json({ ok: true, organizationId, limit, result });
}

// The scheduler re-enters each persisted actor's short DB phase before work.
export const POST = POSTHandler;
