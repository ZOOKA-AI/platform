import "server-only";

import { countExecutions } from "@/lib/agents/command-center";
import { WORKER_TOOLS } from "@/lib/agents/worker";

/**
 * A task's attempts against its own tool's limit.
 *
 * The task page used to assume three attempts for every task, so a platform check (one
 * attempt) showed 1/3 and kept offering a retry the worker would then stop at the limit.
 * The limit is the tool's, and a task with no known tool keeps the old default.
 */
export async function taskAttemptBudget(input: {
  organizationId: string;
  taskId: string;
  payload: unknown;
}): Promise<{
  attempts: number;
  maxAttempts: number | null;
  exhausted: boolean;
}> {
  const payload = (input.payload ?? {}) as { tool?: unknown };
  const tool =
    typeof payload.tool === "string" ? WORKER_TOOLS[payload.tool] : undefined;
  const attempts = await countExecutions(input.organizationId, input.taskId);
  const maxAttempts = tool ? tool.maxAttempts : null;
  return {
    attempts,
    maxAttempts,
    exhausted: maxAttempts !== null && attempts >= maxAttempts,
  };
}
