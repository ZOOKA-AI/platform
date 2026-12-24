import type postgres from "postgres";

/**
 * Candidate selection, deliberately *not* a claim.
 *
 * The claim belongs to `claimTask`, which is one conditional UPDATE
 * (`... where id = ? and status = 'pending'`) — that single statement is what makes two
 * workers racing for the same task safe: exactly one gets the row, the other is told the
 * task is not pending and moves on. Pre-claiming here would set the status first and make
 * the real claim fail for everybody, which is how an earlier version of this file turned
 * every task into a rejected run and left the queue stuck on 'running'.
 */
export function candidateReader(sql: postgres.Sql, tool: string) {
  // A held task must not monopolise a single-slot poll. Keep the exact database
  // timestamp and UUID so equal timestamps also progress. Restarting resets order only.
  interface Task {
    id: string;
    organizationId: string;
    stamp: string;
  }
  let cursor: Task | undefined;
  return async (limit: number): Promise<Task[]> => {
    const rows = await sql<Task[]>`
      select t.id, t."organizationId", t."createdAt"::text as stamp
        from "AgentTask" t
       where t.status = 'pending'
         and t.payload->>'tool' = ${tool}
         and not exists (
           select 1 from "AgentExecution" e
           where e."taskId" = t.id and e.status = 'running'
         )
       order by (t."createdAt", t.id) <= (${cursor?.stamp ?? null}::text::timestamp, ${cursor?.id ?? null}::uuid),
                t."createdAt", t.id
       limit ${limit}`;
    cursor = rows.at(-1);
    return rows;
  };
}

export async function executeWorkerTask(
  task: { id: string; organizationId: string },
  sql: postgres.Sql,
  tool: string,
  log: (event: string, detail: Record<string, unknown>) => void
) {
  const { runTask } = await import("../../lib/agents/worker");
  const { admittedStep, admitWorkspaceRun } = await import(
    "../../lib/agents/admission"
  );
  const [agent] = await sql<
    {
      id: string;
      organizationId: string;
      allowedTools: unknown;
      updateWithoutApproval: boolean;
      deleteWithoutApproval: boolean;
      sendMessagesWithoutApproval: boolean;
    }[]
  >`
    select a.id, a."organizationId", a."allowedTools", a."updateWithoutApproval",
           a."deleteWithoutApproval", a."sendMessagesWithoutApproval"
      from "AgentTask" t
      join "AgentIdentity" a on a."organizationId" = t."organizationId"
       and a.environment = t.environment
       and (t."ownerAgentId" is null or t."ownerAgentId" = a.id)
     where t.id = ${task.id} and t."organizationId" = ${task.organizationId}
       and t.status = 'pending' and a.status = 'active'
       and t.payload->>'tool' = ${tool}
       and a.scopes::jsonb ?& array['task:claim', 'task:report']
       and (a."allowedTools" is null or (
         jsonb_typeof(a."allowedTools"::jsonb) = 'array'
         and a."allowedTools"::jsonb ? ${tool}
       ))
     order by a."createdAt", a.id limit 1`;
  if (!agent) {
    const parked = await sql`
      update "AgentTask" t
         set status = 'blocked', evidence = 'no_eligible_agent_identity'
       where t.id = ${task.id} and t."organizationId" = ${task.organizationId}
         and t.status = 'pending'
         and t.payload->>'tool' = ${tool}
         and not exists (
           select 1 from "AgentExecution" e
            where e."taskId" = t.id and e.status = 'running'
         )
       returning t.id`;
    log("no_eligible_agent_identity", {
      taskId: task.id,
      organizationId: task.organizationId,
      parked: parked.length === 1,
    });
    return;
  }

  const started = Date.now();
  try {
    // One short tenant transaction per database step, not one around the whole run: the claim,
    // the lease and each heartbeat must commit while the tool works, so a second process sees a
    // live lease and recovery can take over a dead one.
    const outcome = await runTask(agent, {
      taskId: task.id,
      tool,
      step: admittedStep(task.organizationId),
      admission: () => admitWorkspaceRun(task.organizationId),
    });

    // A task that stays 'running' with no execution record is the failure this loop must
    // never produce: nothing is working on it, and the scheduler only repairs executions.
    if (!outcome.ok && outcome.executionId === null) {
      const reason = outcome.error ?? outcome.status;
      // "Lost the race" is not a failure of the task: another worker claimed it, which is
      // the normal outcome when several are polling. The observed string is
      // `task_already_claimed`, so this matches by pattern rather than by one guess.
      const lost = /already_claimed|not_pending|task_not_found/.test(reason);
      const deferred =
        reason === "workspace_at_capacity" ||
        reason === "emergency_stop" ||
        reason === "approval_required";
      if (!lost && !deferred) {
        // tool_not_authorized and friends are configuration errors: park the task where a
        // person will see it rather than leaving it looking busy.
        await sql`update "AgentTask" set status='blocked', evidence=${reason} where id=${task.id} and "organizationId"=${task.organizationId} and status='pending' and payload->>'tool' = ${tool}`.catch(
          () => undefined
        );
      }
      log("task_not_run", { taskId: task.id, reason });
      return;
    }

    log("task_finished", {
      taskId: task.id,
      ok: outcome.ok,
      status: outcome.status,
      executionId: outcome.executionId,
      ms: Date.now() - started,
    });
  } catch {
    log("task_threw", { taskId: task.id, error: "worker_execution_failed" });
  }
}
