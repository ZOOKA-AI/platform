import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireTestValue } from "@/tests/helpers/require-test-value";

const state = vi.hoisted(() => ({
  task: {} as Record<string, unknown>,
  connections: new Map<string, Record<string, unknown>>(),
  members: new Map<string, string>(),
  credentialReads: [] as unknown[][],
  providerCalls: [] as { authorization: string | null; inDb: boolean }[],
  claims: 0,
  starts: 0,
  finishes: [] as Record<string, unknown>[],
  approval: "approved",
  requireApproval: false,
  phase: null as null | { organizationId: string; userId?: string | null },
  memberChecks: 0,
  revokeOnCheck: 0,
  cancelDuringFetch: false,
  paid: true,
  admissionError: null as string | null,
  admissions: [] as Record<string, unknown>[],
  approvalInputs: [] as Record<string, unknown>[],
  stop: false,
  internalRuns: 0,
}));

vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderScope: async (_org: string, work: () => Promise<unknown>) =>
    work(),
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runAfterResponseInTenant: async (
    _actor: unknown,
    work: () => Promise<unknown>
  ) => work(),
  runInTenantPhase: async (
    actor: { organizationId: string; userId?: string | null },
    work: () => Promise<unknown>
  ) => {
    if (state.phase) {
      throw new Error("nested_database_phase");
    }
    state.phase = actor;
    try {
      return await work();
    } finally {
      state.phase = null;
    }
  },
}));
vi.mock("@/lib/agents/task-admission", () => ({
  reserveTaskAgentUsage: async (input: Record<string, unknown>) => {
    state.admissions.push(input);
    return state.admissionError
      ? { ok: false, error: state.admissionError }
      : { ok: true, reservationId: "reserved", reused: true };
  },
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: async () => {
    if (state.phase) {
      throw new Error("billing_network_lookup_inside_db_phase");
    }
    return { isPaid: state.paid, plan: state.paid ? "pro" : "free" };
  },
}));
vi.mock("@/lib/agents/emergency", () => ({
  isEmergencyStopped: async () => state.stop,
}));
vi.mock("@/lib/agents/command-center", () => ({
  getTask: async () => ({ ...state.task }),
  getTaskDispatchMetadata: async ({ agentId }: { agentId: string }) =>
    state.task.ownerAgentId && state.task.ownerAgentId !== agentId
      ? null
      : { ...state.task },
  taskActorCanExecute: async (org: string, user: string, tool: string) => {
    state.memberChecks += 1;
    if (state.revokeOnCheck === state.memberChecks) {
      state.members.delete(`${org}:${user}`);
    }
    return (
      tool === "github_repo_probe"
        ? ["owner", "admin"]
        : ["owner", "admin", "member"]
    ).includes(state.members.get(`${org}:${user}`) ?? "");
  },
  getWorkspaceConnection: async (...args: [string, string, string]) => {
    state.credentialReads.push(args);
    return state.connections.get(args.join(":")) ?? null;
  },
  countExecutions: async () => 0,
  countCrashRecoveries: async () => 0,
  claimTask: async (agent: { id: string }) => {
    if (state.task.status !== "pending") {
      return { ok: false, error: "task_already_claimed" };
    }
    state.claims += 1;
    state.task.status = "in_progress";
    state.task.ownerAgentId = agent.id;
    return { ok: true };
  },
  startExecution: async () => {
    state.starts += 1;
    return { ok: true, execution: { id: "execution" } };
  },
  requestTaskApproval: async (
    _agent: unknown,
    input: Record<string, unknown>
  ) => {
    state.approvalInputs.push(input);
    return { outcome: state.approval };
  },
  reportTask: async (_agent: unknown, input: { status: string }) => {
    state.task.status = input.status;
    return true;
  },
  reportLoadedSkill: async () => true,
  finishExecution: async (input: Record<string, unknown>) => {
    state.finishes.push(input);
    return true;
  },
  settleWorkerSuccess: async (
    _agent: unknown,
    input: Record<string, unknown>
  ) => {
    state.finishes.push({ status: "succeeded", resultSummary: input.summary });
    state.task.status = "completed";
    return true;
  },
  settleWorkerFailure: async (
    _agent: unknown,
    input: Record<string, unknown>
  ) => {
    state.finishes.push({ status: input.status, error: input.error });
    if (state.task.status !== "cancelled") {
      state.task.status = "failed";
    }
    return true;
  },
  latestExecution: async () => null,
}));
vi.mock("@/lib/agents/agent-tools", () => ({
  agentAllowsTool: (agent: { allowedTools?: unknown }, tool: string) =>
    agent.allowedTools === null ||
    (Array.isArray(agent.allowedTools) && agent.allowedTools.includes(tool)),
  permissionsRequiringApproval: () => (state.requireApproval ? ["read"] : []),
  permissionsForTool: () => ["update"],
}));
vi.mock("@/lib/integrations/catalog", () => ({
  decryptTokens: (value: string) => JSON.parse(value),
  listWorkspaceIntegrations: async (_org: string, user: string) => [
    { providerId: user, status: "connected" },
  ],
}));
vi.mock("@/lib/agents/worker-lease", () => ({
  HEARTBEAT_MS: 30_000,
  LEASE_MS: 90_000,
  heartbeat: async () => true,
  idempotencyKey: (task: string, tool: string, attempt: number) =>
    `${task}:${tool}:${attempt}`,
  leaseDeadline: () => new Date(),
}));
vi.mock("@/lib/integrations/connectors/execute", () => ({
  runConnectorOperation: async (input: {
    userId: string;
    runDb: { actor: unknown };
    signal: AbortSignal;
  }) => ({
    ok: true,
    userId: input.userId,
    actor: input.runDb.actor,
    cancelled: input.signal.aborted,
  }),
}));
// Unrelated tools do not run in this suite and must not initialize services.
vi.mock("@/lib/agents/worker-tools/project-document", () => ({
  projectDocumentCreate: { name: "project_document_create" },
}));
vi.mock("@/lib/agents/worker-tools/studio-promo", () => ({
  studioPromoVideo: { name: "studio_promo_video" },
}));
vi.mock("@/lib/agents/worker-tools/studio-ai-generate", () => ({
  studioAiGenerate: { name: "studio_ai_generate" },
}));
vi.mock("@/lib/agents/worker-tools/workspace-readiness", () => ({
  workspaceReadinessInspect: {
    name: "workspace_readiness_inspect",
    readOnly: true,
    timeoutMs: 1000,
    maxAttempts: 1,
    run: async () => {
      state.internalRuns += 1;
      return { ok: true, summary: "Synthetic internal result", evidence: {} };
    },
  },
}));
vi.mock("@/lib/agents/worker-tools/load-skill", () => ({
  loadSkill: { name: "load_skill" },
}));
vi.mock("@/lib/agents/worker-tools/daily-evolution", () => ({
  dailyEvolutionCycle: { name: "daily_evolution_cycle" },
}));
vi.mock("@/lib/agents/worker-tools/browser-task", () => ({
  browserTaskRun: {
    name: "browser_task_run",
    readOnly: false,
    internalWrite: true,
    timeoutMs: 1000,
    maxAttempts: 1,
    run: async () => {
      state.providerCalls.push({
        authorization: null,
        inDb: state.phase !== null,
      });
      return { ok: true, summary: "Synthetic approved action", evidence: {} };
    },
  },
}));
vi.mock("@/lib/agents/worker-tools/studio-media", () => ({
  studioAssetList: {},
  studioAudioEdit: {},
  studioBackgroundRemove: {},
  studioImageEdit: {},
  studioNarration: {},
  studioVideoRender: {},
}));

import { runTask } from "@/lib/agents/worker";

const ORG = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "aaaaaaaa-2222-4222-8222-222222222222";
const TASK = "99999999-1111-4111-8111-111111111111";
const agent = { id: "agent-a", organizationId: ORG, allowedTools: null };

const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
  state.providerCalls.push({
    authorization: new Headers(init?.headers).get("authorization"),
    inDb: state.phase !== null,
  });
  if (state.cancelDuringFetch) {
    state.task.status = "cancelled";
  }
  return Response.json({
    full_name: "zooka-ai/platform",
    default_branch: "main",
  });
}) as typeof fetch;

const run = (
  payload: Record<string, unknown> = { repo: "zooka-ai/platform", paths: [] }
) =>
  runTask(agent, {
    taskId: TASK,
    tool: "github_repo_inspect",
    payload,
    fetchImpl,
  });

beforeEach(() => {
  state.task = {
    id: TASK,
    organizationId: ORG,
    actorUserId: A,
    createdBy: "user:aaaaaaaa",
    payload: {
      tool: "github_repo_inspect",
      repo: "zooka-ai/platform",
      paths: [],
    },
    status: "pending",
  };
  state.connections.clear();
  state.members = new Map([
    [`${ORG}:${A}`, "owner"],
    [`${ORG}:${B}`, "admin"],
  ]);
  for (const [user, token] of [
    [A, "synthetic_user_a"],
    [B, "synthetic_user_b"],
  ]) {
    state.connections.set(`${ORG}:github:${user}`, {
      encryptedTokens: JSON.stringify({ accessToken: token }),
      status: "connected",
      tokenExpiresAt: null,
    });
  }
  state.credentialReads = [];
  state.providerCalls = [];
  state.claims = 0;
  state.starts = 0;
  state.finishes = [];
  state.approval = "approved";
  state.requireApproval = false;
  state.phase = null;
  state.memberChecks = 0;
  state.revokeOnCheck = 0;
  state.cancelDuringFetch = false;
  state.paid = true;
  state.admissionError = null;
  state.admissions = [];
  state.approvalInputs = [];
  state.stop = false;
  state.internalRuns = 0;
  vi.unstubAllEnvs();
});

describe("persisted task actor controls every credential lookup", () => {
  it("refuses an internal tool substituted for declared personal work before any claim", async () => {
    state.paid = false;
    expect(
      await runTask(agent, {
        taskId: TASK,
        tool: "workspace_readiness_inspect",
        payload: { label: "Substitute" },
        fetchImpl,
      })
    ).toMatchObject({ ok: false, error: "stored_task_mismatch" });
    expect(state.task.status).toBe("pending");
    expect(state.claims).toBe(0);
    expect(state.starts).toBe(0);
    expect(state.internalRuns).toBe(0);
    expect(state.admissions).toEqual([]);
    expect(state.providerCalls).toEqual([]);
  });

  it("refuses a personal tool substituted for declared internal work", async () => {
    state.task.payload = {
      tool: "workspace_readiness_inspect",
      label: "Workspace report",
    };
    expect(await run()).toMatchObject({
      ok: false,
      error: "stored_task_mismatch",
    });
    expect(state.claims).toBe(0);
    expect(state.admissions).toEqual([]);
    expect(state.credentialReads).toEqual([]);
    expect(state.providerCalls).toEqual([]);
  });

  it("preserves declared actorless operational work when the exact tool matches", async () => {
    state.task.actorUserId = null;
    state.task.payload = {
      tool: "workspace_readiness_inspect",
      label: "Workspace report",
    };
    state.paid = false;
    expect(
      await runTask(agent, {
        taskId: TASK,
        tool: "workspace_readiness_inspect",
        fetchImpl,
      })
    ).toMatchObject({ ok: true, status: "completed" });
    expect(state.internalRuns).toBe(1);
    expect(state.admissions).toEqual([]);
    expect(state.providerCalls).toEqual([]);
  });

  it("isolates two users whose audit labels collide in the same workspace", async () => {
    expect((await run()).ok).toBe(true);
    state.task.actorUserId = B;
    state.task.status = "pending";
    expect((await run()).ok).toBe(true);
    expect(state.credentialReads).toEqual([
      [ORG, "github", A],
      [ORG, "github", B],
    ]);
    expect(state.providerCalls.map((call) => call.authorization)).toEqual([
      "Bearer synthetic_user_a",
      "Bearer synthetic_user_b",
    ]);
    expect(state.providerCalls.every((call) => !call.inDb)).toBe(true);
  });

  it("ignores actor IDs supplied in model or worker request payloads", async () => {
    state.task.payload = {
      tool: "github_repo_inspect",
      repo: "zooka-ai/platform",
      paths: [],
      actorUserId: B,
      userId: B,
    };
    expect((await run()).ok).toBe(true);
    expect(state.credentialReads).toEqual([[ORG, "github", A]]);
    state.credentialReads = [];
    expect(
      await run({ repo: "zooka-ai/platform", paths: [], actorUserId: A })
    ).toMatchObject({ error: "stored_task_mismatch" });
    expect(state.credentialReads).toEqual([]);
  });

  it.each([null, undefined, "aaaaaaaa", `user:${A}`])(
    "refuses legacy actor %s before claim even with a full ID in payload",
    async (actorUserId) => {
      state.task.actorUserId = actorUserId;
      state.task.createdBy = `user:${A}`;
      state.task.payload = { actorUserId: A };
      expect(
        await run({ repo: "zooka-ai/platform", actorUserId: A })
      ).toMatchObject({ error: "task_actor_required", executionId: null });
      expect(state.claims).toBe(0);
      expect(state.providerCalls).toHaveLength(0);
    }
  );

  it.each([undefined, "removed"])(
    "refuses removed creator role %s",
    async (role) => {
      if (role) {
        state.members.set(`${ORG}:${A}`, role);
      } else {
        state.members.delete(`${ORG}:${A}`);
      }
      expect(await run()).toMatchObject({
        error: "task_actor_not_authorized",
        executionId: null,
      });
      expect(state.claims).toBe(0);
      expect(state.credentialReads).toHaveLength(0);
    }
  );

  it("checks membership again immediately before claiming", async () => {
    state.revokeOnCheck = 2;
    expect(await run()).toMatchObject({ error: "task_actor_not_authorized" });
    expect(state.claims).toBe(0);
  });

  it("never falls back to B or the platform when A is not connected", async () => {
    state.connections.delete(`${ORG}:github:${A}`);
    vi.stubEnv("WORKER_ALLOW_SHARED_CREDENTIAL", "1");
    vi.stubEnv("WORKER_GITHUB_TOKEN", "synthetic_platform_owner");
    vi.stubEnv("GITHUB_ACCESS_TOKEN", "synthetic_platform_owner_fallback");
    expect(await run()).toMatchObject({ ok: false, error: "not_connected" });
    expect(state.credentialReads).toEqual([[ORG, "github", A]]);
    expect(state.providerCalls).toHaveLength(0);
  });

  it("permits a current regular member to read that member's own account", async () => {
    state.members.set(`${ORG}:${A}`, "member");
    expect((await run()).ok).toBe(true);
    expect(state.credentialReads).toEqual([[ORG, "github", A]]);
  });

  it("refuses a different assigned agent before any private task execution", async () => {
    state.task.ownerAgentId = "agent-other";
    expect(await run()).toMatchObject({
      error: "task_not_found",
      executionId: null,
    });
    expect(state.claims).toBe(0);
    expect(state.credentialReads).toHaveLength(0);
  });

  it.each(["expired", "error"])(
    "refuses the actor's %s grant",
    async (status) => {
      requireTestValue(state.connections.get(`${ORG}:github:${A}`)).status =
        status;
      expect(await run()).toMatchObject({
        ok: false,
        error: "credential_expired",
      });
      expect(state.providerCalls).toHaveLength(0);
    }
  );
});

describe("paid Agent admission is independent of a model or dispatcher payload", () => {
  it("refuses a downgraded plan even if the task already has a reservation", async () => {
    state.paid = false;
    state.task.agentUsageReservationId = "old-server-reservation";
    expect(await run()).toMatchObject({
      error: "agent_mode_required",
      executionId: null,
    });
    expect(state.admissions).toHaveLength(0);
    expect(state.claims).toBe(0);
    expect(state.providerCalls).toHaveLength(0);
  });

  it.each(["agent_run_quota_exceeded", "task_admission_invalid"])(
    "never starts the provider after %s",
    async (error) => {
      state.admissionError = error;
      expect(await run()).toMatchObject({ error, executionId: null });
      expect(state.admissions[0]).toMatchObject({
        organizationId: ORG,
        userId: A,
        taskId: TASK,
        agentId: agent.id,
      });
      expect(state.starts).toBe(0);
      expect(state.providerCalls).toHaveLength(0);
    }
  );

  it("refuses a different declared command and never adopts caller billing fields", async () => {
    state.task.payload = { tool: "connector_status" };
    expect(await run()).toMatchObject({ error: "stored_task_mismatch" });
    state.task.payload = {
      tool: "github_repo_inspect",
      repo: "zooka-ai/platform",
      paths: [],
    };
    expect(
      await run({
        repo: "zooka-ai/platform",
        paths: [],
        agentUsageReservationId: "forged",
        isPaid: true,
      })
    ).toMatchObject({ error: "stored_task_mismatch" });
    expect(state.admissions).toHaveLength(0);
    expect(state.providerCalls).toHaveLength(0);
  });

  it("keeps a cancelled task and a stopped workspace from reaching credentials", async () => {
    state.task.status = "cancelled";
    expect(await run()).toMatchObject({ error: "task_already_claimed" });
    state.task.status = "pending";
    state.stop = true;
    expect(await run()).toMatchObject({ error: "emergency_stop" });
    expect(state.admissions).toHaveLength(0);
    expect(state.providerCalls).toHaveLength(0);
  });

  it("requires approval for the exact external update despite unattended-update settings", async () => {
    const payload = {
      tool: "browser_task_run",
      startUrl: "https://example.test",
      steps: [{ action: "type", selector: "input", text: "Synthetic" }],
    };
    state.task.payload = payload;
    state.approval = "pending";
    expect(
      await runTask(
        { ...agent, updateWithoutApproval: true },
        { taskId: TASK, tool: "browser_task_run" }
      )
    ).toMatchObject({ error: "approval_required" });
    expect(state.approvalInputs[0]).toMatchObject({
      taskId: TASK,
      permissions: ["update"],
      payload: { startUrl: payload.startUrl, steps: payload.steps },
    });
    expect(state.claims).toBe(0);
    state.approval = "approved";
    expect(
      (
        await runTask(
          { ...agent, updateWithoutApproval: true },
          { taskId: TASK, tool: "browser_task_run" }
        )
      ).ok
    ).toBe(true);
    expect(state.providerCalls.every((call) => !call.inDb)).toBe(true);
  });
});

describe("approval, resume and cancellation preserve ownership", () => {
  it("waits before claim, then resumes with the original actor", async () => {
    state.requireApproval = true;
    state.approval = "pending";
    expect(await run()).toMatchObject({
      status: "awaiting_approval",
      error: "approval_required",
    });
    expect(state.claims).toBe(0);
    state.approval = "approved";
    const outcome = await runTask(
      { ...agent, id: "agent-b" },
      {
        taskId: TASK,
        tool: "github_repo_inspect",
        payload: { repo: "zooka-ai/platform", paths: [] },
        fetchImpl,
      }
    );
    expect(outcome.ok).toBe(true);
    expect(state.credentialReads).toEqual([[ORG, "github", A]]);
    expect(state.starts).toBe(1);
  });

  it("revalidates the actor after approval instead of adopting the approver", async () => {
    state.requireApproval = true;
    state.approval = "pending";
    await run();
    state.approval = "approved";
    state.members.delete(`${ORG}:${A}`);
    expect(await run()).toMatchObject({ error: "task_actor_not_authorized" });
    expect(state.claims).toBe(0);
    expect(state.providerCalls).toHaveLength(0);
  });

  it("keeps cancellation authoritative after a provider read", async () => {
    state.cancelDuringFetch = true;
    expect(await run()).toMatchObject({
      status: "cancelled",
      error: "cancelled_during_execution",
    });
    expect(state.finishes.at(-1)).toMatchObject({ status: "cancelled" });
  });
});
