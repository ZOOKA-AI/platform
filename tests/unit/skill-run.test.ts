import { beforeEach, describe, expect, test, vi } from "vitest";

/**
 * skill_run composes tools; it must never widen what an agent was assigned.
 *
 * The worker registry is replaced with stub tools so each step is observable. The rules under
 * test: every required tool must be assigned to the running agent (checked before any step
 * runs, unreadable or missing policy denies), only read-only tools run, a failed step fails the
 * run, and an unknown or unnamed skill never falls back to a default.
 */

const calls = vi.hoisted(() => ({
  ran: [] as string[],
  fail: new Set<string>(),
  abortAt: null as string | null,
  controller: null as AbortController | null,
  payloads: {} as Record<string, Record<string, unknown>>,
}));

vi.mock("server-only", () => ({}));

function stub(name: string, readOnly = true) {
  return {
    name,
    readOnly,
    timeoutMs: 1000,
    maxAttempts: 1,
    description: name,
    async run(context: { payload: Record<string, unknown> }) {
      calls.ran.push(name);
      calls.payloads[name] = context.payload;
      if (calls.abortAt === name) {
        calls.controller?.abort();
      }
      return calls.fail.has(name)
        ? { ok: false, summary: `${name} failed`, error: "boom" }
        : { ok: true, summary: `${name} ok`, evidence: { name } };
    },
  };
}

vi.mock("@/lib/agents/worker", () => ({
  WORKER_TOOLS: {
    workspace_readiness_inspect: stub("workspace_readiness_inspect"),
    vercel_deployment_inspect: stub("vercel_deployment_inspect"),
    github_repo_inspect: stub("github_repo_inspect"),
    connector_status: stub("connector_status"),
    skill_run: stub("skill_run"),
  },
}));

const { skillRun } = await import("@/lib/agents/worker-tools/skill-run");

const AUDIT_TOOLS = [
  "workspace_readiness_inspect",
  "vercel_deployment_inspect",
  "github_repo_inspect",
  "connector_status",
];

interface LooseResult {
  ok: boolean;
  summary: string;
  error?: string;
  evidence?: unknown;
}

function run(
  payload: Record<string, unknown>,
  allowedTools: unknown,
  signal = new AbortController().signal
): Promise<LooseResult> {
  return skillRun.run({
    organizationId: "org-a",
    agentId: "agent-1",
    taskId: "task-1",
    payload,
    signal,
    fetchImpl: fetch,
    allowedTools,
  });
}

beforeEach(() => {
  calls.ran = [];
  calls.fail = new Set();
  calls.abortAt = null;
  calls.controller = null;
  calls.payloads = {};
});

describe("skill_run never widens an agent's assignment", () => {
  test("an agent missing one required tool runs nothing", async () => {
    const result = await run({ skillId: "platform-audit" }, [
      "skill_run",
      "workspace_readiness_inspect",
    ]);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("skill_tools_not_assigned");
    expect(result.summary).toContain("vercel_deployment_inspect");
    expect(calls.ran).toEqual([]);
  });

  test("the single-tool inspector cannot reach the platform audit", async () => {
    const result = await run({ skillId: "platform-audit" }, [
      "workspace_readiness_inspect",
    ]);
    expect(result.error).toBe("skill_tools_not_assigned");
    expect(calls.ran).toEqual([]);
  });

  test("an unreadable policy (field never loaded) denies", async () => {
    const result = await run({ skillId: "platform-audit" }, undefined);
    expect(result.error).toBe("skill_tools_not_assigned");
    expect(calls.ran).toEqual([]);
  });

  test("a malformed stored policy denies", async () => {
    const result = await run({ skillId: "platform-audit" }, "everything");
    expect(result.error).toBe("skill_tools_not_assigned");
    expect(calls.ran).toEqual([]);
  });

  test("an agent assigned every tool runs each step in order with evidence", async () => {
    const result = await run(
      {
        skillId: "platform-audit",
        toolPayloads: { workspace_readiness_inspect: { label: "Audit" } },
      },
      ["skill_run", ...AUDIT_TOOLS]
    );
    expect(result.ok).toBe(true);
    expect(result.summary).toMatch(
      /^\[platform-audit\] Platform Audit: 4\/4 steps passed\./
    );
    expect(calls.ran).toEqual(AUDIT_TOOLS);
    const evidence = result.evidence as { passed: number; total: number };
    expect(evidence.passed).toBe(4);
    expect(evidence.total).toBe(4);
  });
});

describe("skill_run reports honestly", () => {
  test("one failed step fails the run and is named", async () => {
    calls.fail.add("github_repo_inspect");
    const result = await run({ skillId: "platform-audit" }, [
      "skill_run",
      ...AUDIT_TOOLS,
    ]);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("skill_steps_failed");
    expect(result.summary).toContain("3/4 steps passed");
    expect(result.summary).toContain("github_repo_inspect: boom");
  });

  test("an unnamed skill is refused, never defaulted", async () => {
    const result = await run({}, ["skill_run", ...AUDIT_TOOLS]);
    expect(result.error).toBe("unknown_skill");
    expect(calls.ran).toEqual([]);
  });

  test("an unknown skill is refused", async () => {
    const result = await run({ skillId: "drop-everything" }, null);
    expect(result.error).toBe("unknown_skill");
  });

  test("a writing mode is refused even for a skill that lists it", async () => {
    const result = await run(
      { skillId: "agent-failover", mode: "execute" },
      null
    );
    expect(result.error).toBe("mode_not_allowed");
    expect(calls.ran).toEqual([]);
  });
});

describe("skill_run rejects interrupted results", () => {
  test.each([
    ["platform-audit", "connector_status", AUDIT_TOOLS],
    ["connector-probe-matrix", "connector_status", ["connector_status"]],
    ["platform-audit", "vercel_deployment_inspect", AUDIT_TOOLS.slice(0, 2)],
  ] as const)(
    "rejects a late successful step in %s (%s)",
    async (skillId, abortAt, expected) => {
      calls.controller = new AbortController();
      calls.abortAt = abortAt;
      const result = await run(
        { skillId },
        ["skill_run", ...AUDIT_TOOLS],
        calls.controller.signal
      );
      expect(result).toMatchObject({ ok: false, error: "aborted" });
      expect(result.evidence).toBeUndefined();
      expect(calls.ran).toEqual(expected);
    }
  );

  test("a pre-aborted skill runs no tools", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await run(
      { skillId: "platform-audit" },
      ["skill_run", ...AUDIT_TOOLS],
      controller.signal
    );
    expect(result).toMatchObject({ ok: false, error: "aborted" });
    expect(calls.ran).toEqual([]);
  });
});

describe("each step gets the same payload a direct task would", () => {
  test("defaults apply and undeclared keys are dropped", async () => {
    await run(
      {
        skillId: "platform-audit",
        toolPayloads: {
          workspace_readiness_inspect: { label: "Audit", injected: "x" },
          github_repo_inspect: { secretName: "STEAL" },
        },
      },
      ["skill_run", ...AUDIT_TOOLS]
    );
    expect(calls.payloads.workspace_readiness_inspect).toEqual({
      label: "Audit",
    });
    expect(calls.payloads.github_repo_inspect).toEqual({
      repo: "zooka-ai/platform",
    });
    expect(calls.payloads.connector_status).toEqual({});
  });
});

describe("skill_run is a read, not a spend", () => {
  test("it needs no approval and is not classed as spending", async () => {
    vi.doUnmock("@/lib/agents/worker");
    const { permissionsForTool, permissionsRequiringApproval } = await import(
      "@/lib/agents/agent-tools"
    );
    expect(permissionsForTool("skill_run")).toEqual(["read"]);
    expect(permissionsRequiringApproval("skill_run", {}, null)).toEqual([]);
  });
});
