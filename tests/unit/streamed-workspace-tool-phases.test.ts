import type { ExpectStatic } from "vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createBrowserTools } from "@/lib/ai/tools/browser";
import { createLaunchTools } from "@/lib/ai/tools/launch";
import { createPlatformTools } from "@/lib/ai/tools/platform";
import { createReadUrl } from "@/lib/ai/tools/read-url";
import { createSaveMemory } from "@/lib/ai/tools/save-memory";
import { createWebSearch } from "@/lib/ai/tools/web-search";
import {
  commanderActiveDb,
  commanderContextEnded,
  runWithCommanderDb,
} from "@/lib/db/tenant-context";

interface Context {
  organizationId: string;
  userId: string;
}
type Phase = Context & { sequence: number };
type RunDb = <T>(work: () => Promise<T>) => Promise<T>;
const m = vi.hoisted(() => ({
  save: vi.fn(),
  createPlan: vi.fn(),
  readPlan: vi.fn(),
  listPlans: vi.fn(),
  listSessions: vi.fn(),
  createSession: vi.fn(),
  getSession: vi.fn(),
  control: vi.fn(),
  evidence: vi.fn(),
  event: vi.fn(),
  screenshot: vi.fn(),
  navigate: vi.fn(),
  quota: vi.fn(),
  usage: vi.fn(),
  fetch: vi.fn(),
  guardedFetch: vi.fn(),
  entitlements: vi.fn(),
  billing: vi.fn(),
  skills: vi.fn(),
  admin: vi.fn(),
  health: vi.fn(),
  phases: [] as Phase[],
  failCommit: false,
}));
vi.mock("ai", () => ({ tool: (definition: unknown) => definition }));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: transact }));
vi.mock("@/lib/db/agent-memory", () => ({ saveAgentMemory: m.save }));
vi.mock("@/lib/saas/quota", () => ({
  checkQuota: m.quota,
  recordUsage: m.usage,
}));
vi.mock("@/lib/studio/outbound-guard", () => ({
  guardedFetch: m.guardedFetch,
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: m.entitlements,
}));
vi.mock("@/lib/db/queries", () => ({
  db: {},
  getWorkspaceBilling: m.billing,
  getAdminOverview: m.admin,
}));
vi.mock("@/lib/db/skills", () => ({ listWorkspaceSkills: m.skills }));
vi.mock("@/lib/agents/command-center", () => ({
  listAgents: vi.fn(),
  listApprovals: vi.fn(),
}));
vi.mock("@/lib/agents/schedule", () => ({ listSchedules: vi.fn() }));
vi.mock("@/lib/projects/store", () => ({
  listProjects: vi.fn(),
  createProject: vi.fn(),
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  isGoogleDriveConfigured: () => true,
}));
vi.mock("@/lib/integrations/live-status", () => ({
  getLiveIntegrationStatus: m.health,
}));
vi.mock("@/lib/agents/launch-store", () => ({
  createStoredPlan: m.createPlan,
  getStoredPlan: m.readPlan,
  listStoredPlans: m.listPlans,
}));
vi.mock("@/lib/browser/sessions", async (original) => ({
  ...(await original<typeof import("@/lib/browser/sessions")>()),
  sessionTarget: async () => "fixture-generation",
  listSessions: m.listSessions,
  createSession: m.createSession,
  getSession: m.getSession,
  controlSession: m.control,
  recordEvidence: m.evidence,
  appendEvent: m.event,
}));
vi.mock("@/lib/browser/runtime", () => ({
  browserRuntime: () => ({
    observe: () => () => true,
    has: () => true,
    engine: () => "fixture",
    screenshot: m.screenshot,
    navigate: m.navigate,
  }),
}));

async function transact<T>(
  context: Context,
  work: () => Promise<T>
): Promise<T> {
  if (commanderActiveDb() !== null) {
    throw new Error(
      "Cannot start a tenant phase with an active request transaction"
    );
  }
  const phase = { ...context, sequence: m.phases.length };
  const lifetime = { active: true };
  m.phases.push(phase);
  try {
    const value = await runWithCommanderDb(phase, work, lifetime);
    if (m.failCommit) {
      throw new Error("synthetic_commit_failure");
    }
    return value;
  } finally {
    lifetime.active = false;
  }
}

// The callback is registered in the real ALS context, then released only after
// the request owner has closed it. Storage mocks refuse that inherited handle.
async function afterRequest<T>(
  expect: ExpectStatic,
  work: () => Promise<T>
): Promise<T> {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  let result!: Promise<T>;
  await runWithCommanderDb({ request: true }, async () => {
    result = ready.then(async () => {
      expect(commanderContextEnded()).toBe(true);
      return work();
    });
  });
  release();
  return result;
}

function activeFor(
  expect: ExpectStatic,
  organizationId: string,
  userId = `user-${organizationId}`
) {
  expect(commanderContextEnded()).toBe(false);
  expect(commanderActiveDb()).toMatchObject({ organizationId, userId });
}
const identity = (organizationId = "a") => ({
  organizationId,
  userId: `user-${organizationId}`,
});
const invoke = (tool: { execute?: unknown }, input = {}) =>
  (
    tool.execute as (
      value: unknown,
      options: unknown
    ) => Promise<Record<string, unknown>>
  )(input, {});
const live = {
  id: "session-a",
  ownerId: "user-a",
  status: "ready",
  controlHolder: "agent",
  expiresAt: new Date(Date.now() + 600_000),
};
const plan = {
  id: "plan-a",
  title: "Test plan",
  status: "planned",
  steps: [],
  createdAt: "2026-12-08",
};

beforeEach(({ expect }) => {
  vi.resetAllMocks();
  m.phases.length = 0;
  m.failCommit = false;
  vi.stubEnv("TAVILY_API_KEY", "synthetic-test-token");
  vi.stubGlobal("fetch", m.fetch);
  m.quota.mockImplementation(
    async (user: string, _feature: string, org: string, runDb: RunDb) => {
      expect(commanderActiveDb()).toBeNull();
      return runDb(async () => {
        activeFor(expect, org, user);
        return { allowed: true, used: 0, limit: 10, remaining: 10 };
      });
    }
  );
  m.usage.mockImplementation(
    async (user: string, _feature: string, org: string) => {
      activeFor(expect, org, user);
    }
  );
  m.fetch.mockImplementation(async () => {
    expect(commanderActiveDb()).toBeNull();
    return Response.json({
      results: [
        { title: "Fixture", url: "https://example.test", content: "A source" },
      ],
    });
  });
  m.guardedFetch.mockImplementation(async () => {
    expect(commanderActiveDb()).toBeNull();
    return new Response("A public fixture page", {
      headers: { "content-type": "text/plain" },
    });
  });
  m.entitlements.mockImplementation(async (org: string, runDb: RunDb) => {
    expect(commanderActiveDb()).toBeNull();
    return runDb(async () => {
      activeFor(expect, org);
      return {
        plan: "business",
        canUseAgentMode: true,
        canConnectIntegrations: true,
      };
    });
  });
  m.billing.mockImplementation(async (org: string) => {
    activeFor(expect, org);
    return {
      usage: { messages: 1, agentRuns: 2, webSearches: 3 },
      subscription: { status: "active" },
    };
  });
  m.skills.mockImplementation(async (org: string) => {
    activeFor(expect, org);
    return [{ id: "skill", enabled: true }];
  });
  m.admin.mockImplementation(async (org: string) => {
    activeFor(expect, org);
    return { members: 1 };
  });
  m.health.mockImplementation(
    async (org: string, { runDb }: { runDb: RunDb }) => {
      expect(commanderActiveDb()).toBeNull();
      return runDb(async () => {
        activeFor(expect, org);
        return { connected: new Set(["github"]), needsReconnect: new Set() };
      });
    }
  );
  m.save.mockImplementation(async (input: Context & { key: string }) => {
    activeFor(expect, input.organizationId, input.userId);
    return { key: input.key };
  });
  for (const read of [m.createPlan, m.readPlan]) {
    read.mockImplementation(async (input: { organizationId: string }) => {
      activeFor(expect, input.organizationId);
      return plan;
    });
  }
  m.listPlans.mockImplementation(async (input: { organizationId: string }) => {
    activeFor(expect, input.organizationId);
    return [plan];
  });
  m.listSessions.mockImplementation(async (org: string) => {
    activeFor(expect, org);
    return [live];
  });
  m.event.mockImplementation(async (input: { organizationId: string }) => {
    activeFor(expect, input.organizationId);
    return {};
  });
  m.evidence.mockImplementation(async (input: { organizationId: string }) => {
    activeFor(expect, input.organizationId);
    return { ...input, id: "evidence-a" };
  });
  m.screenshot.mockImplementation(async () => {
    expect(commanderActiveDb()).toBeNull();
    return {
      ok: true,
      path: "/synthetic/frame.png",
      bytes: 32,
      url: "https://example.test",
      title: "Fixture",
    };
  });
  m.navigate.mockImplementation(async () => {
    expect(commanderActiveDb()).toBeNull();
    return { ok: true, url: "https://example.test" };
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("saves memories from concurrent ended requests in the original actor's separate phases", async () => {
  const results = await Promise.all(
    ["a", "b"].map((org) =>
      afterRequest(expect, () =>
        invoke(createSaveMemory(identity(org)), {
          key: `key-${org}`,
          value: "A durable preference",
        })
      )
    )
  );
  expect(results).toEqual([
    { saved: true, key: "key-a" },
    { saved: true, key: "key-b" },
  ]);
  expect(m.phases.map(({ organizationId }) => organizationId).sort()).toEqual([
    "a",
    "b",
  ]);
});

it("does not acknowledge memory persistence when the phase commit fails", async () => {
  m.failCommit = true;
  expect(
    await afterRequest(expect, () =>
      invoke(createSaveMemory(identity()), { key: "test", value: "preference" })
    )
  ).toMatchObject({ saved: false });
});

it("creates and reads launch plans only within the trusted actor's completed DB phases", async () => {
  const tools = createLaunchTools({ ...identity(), canManage: true });
  await afterRequest(expect, () =>
    invoke(tools.createBusinessLaunchPlan, {
      brief: { businessName: "Fixture" },
    })
  );
  expect(
    await afterRequest(expect, () =>
      invoke(tools.readBusinessLaunchPlan, { planId: "plan-a" })
    )
  ).toEqual({ plan });
  expect(
    await afterRequest(expect, () => invoke(tools.readBusinessLaunchPlan))
  ).toMatchObject({ count: 1 });
  expect(m.phases).toHaveLength(3);
});

it("keeps launch management denial before any storage phase", async () => {
  const tools = createLaunchTools({ ...identity(), canManage: false });
  expect(
    await afterRequest(expect, () =>
      invoke(tools.createBusinessLaunchPlan, { brief: {} })
    )
  ).toMatchObject({ error: "forbidden" });
  expect(m.phases).toHaveLength(0);
});

it("stores a streamed screenshot after browser work, with separate evidence and timeline phases", async () => {
  const result = await afterRequest(expect, () =>
    invoke(createBrowserTools(identity()).browserScreenshot, {
      label: "Fixture",
    })
  );
  expect(result).toMatchObject({
    ok: true,
    evidenceUrl:
      "/api/workspace/browser/sessions/session-a/evidence/evidence-a",
  });
  expect(m.screenshot).toHaveBeenCalledOnce();
  // Session lookup, generation check, evidence and event are distinct phases.
  expect(m.phases).toHaveLength(4);
});

it("does not navigate if the session read cannot commit", async () => {
  m.failCommit = true;
  const result = await afterRequest(expect, () =>
    invoke(createBrowserTools(identity()).browserNavigate, {
      url: "https://example.test",
    })
  );
  expect(result).toMatchObject({ ok: false, reason: "session_unavailable" });
  expect(m.navigate).not.toHaveBeenCalled();
});

it("preserves human takeover refusal after the session read phase", async () => {
  m.listSessions.mockImplementation(async (org: string) => {
    activeFor(expect, org);
    return [{ ...live, controlHolder: "human" }];
  });
  const result = await afterRequest(expect, () =>
    invoke(createBrowserTools(identity()).browserNavigate, {
      url: "https://example.test",
    })
  );
  expect(result).toMatchObject({ ok: false, reason: "human_has_control" });
  expect(m.navigate).not.toHaveBeenCalled();
  expect(m.event).not.toHaveBeenCalled();
});

it("passes the same authenticated storage runner to browser session startup", async () => {
  m.listSessions.mockImplementation(async (org: string) => {
    activeFor(expect, org);
    return [];
  });
  m.createSession.mockImplementation(
    async (input: { organizationId: string }) => {
      activeFor(expect, input.organizationId);
      return live;
    }
  );
  m.getSession.mockImplementation(async (org: string) => {
    activeFor(expect, org);
    return live;
  });
  m.control.mockImplementation(
    async ({
      runDb,
    }: {
      runDb: (work: () => Promise<void>) => Promise<void>;
    }) => {
      expect(commanderActiveDb()).toBeNull();
      await runDb(async () => {
        activeFor(expect, "a");
      });
    }
  );
  expect(
    await afterRequest(expect, () =>
      invoke(createBrowserTools(identity()).browserNavigate, {
        url: "https://example.test",
      })
    )
  ).toMatchObject({ ok: true, sessionId: "session-a" });
  expect(m.control).toHaveBeenCalledOnce();
});

it("searches from an ended request with quota and metering in separate trusted phases", async () => {
  const result = await afterRequest(expect, () =>
    invoke(createWebSearch(identity()), { query: "fixture query" })
  );
  expect(result).toMatchObject({ results: [{ title: "Fixture" }] });
  expect(m.fetch).toHaveBeenCalledOnce();
  expect(m.usage).toHaveBeenCalledOnce();
  expect(m.phases).toHaveLength(2);
});

it("reads a public URL outside its quota and metering transactions", async () => {
  const result = await afterRequest(expect, () =>
    invoke(createReadUrl(identity()), { url: "https://example.test" })
  );
  expect(result).toMatchObject({ content: "A public fixture page" });
  expect(m.guardedFetch).toHaveBeenCalledOnce();
  expect(m.usage).toHaveBeenCalledOnce();
  expect(m.phases).toHaveLength(2);
});

it("an exhausted web allowance prevents both search and page requests", async () => {
  m.quota.mockImplementation(
    async (user: string, _feature: string, org: string, runDb: RunDb) => {
      return runDb(async () => {
        activeFor(expect, org, user);
        return { allowed: false, used: 10, limit: 10, remaining: 0 };
      });
    }
  );
  const search = await afterRequest(expect, () =>
    invoke(createWebSearch(identity()), { query: "fixture query" })
  );
  const read = await afterRequest(expect, () =>
    invoke(createReadUrl(identity()), { url: "https://example.test" })
  );
  expect(search).toMatchObject({ code: "quota_exhausted" });
  expect(read.error).toBeDefined();
  expect(m.fetch).not.toHaveBeenCalled();
  expect(m.guardedFetch).not.toHaveBeenCalled();
  expect(m.usage).not.toHaveBeenCalled();
});

it("a failed quota commit never contacts the search provider", async () => {
  m.failCommit = true;
  await expect(
    afterRequest(expect, () =>
      invoke(createWebSearch(identity()), { query: "fixture query" })
    )
  ).rejects.toThrow("synthetic_commit_failure");
  expect(m.fetch).not.toHaveBeenCalled();
});

it("platform account, usage, skills and health tools reopen only their authenticated storage work", async () => {
  const tools = createPlatformTools({
    ...identity(),
    workspaceRole: "owner",
    platformRole: null,
    agentEntitled: true,
  });
  expect(
    await afterRequest(expect, () => invoke(tools.readAccountSummary))
  ).toMatchObject({ ok: true, plan: "business" });
  expect(
    await afterRequest(expect, () => invoke(tools.readWorkspaceUsage))
  ).toMatchObject({ ok: true, messages: { used: 1 } });
  expect(
    await afterRequest(expect, () => invoke(tools.listWorkspaceSkills))
  ).toMatchObject({ ok: true, count: 1 });
  expect(
    await afterRequest(expect, () => invoke(tools.readIntegrationHealth))
  ).toMatchObject({ ok: true, connected: ["github"] });
});

it("platform admin reads use the authenticated phase and withhold success on a commit failure", async () => {
  const tools = createPlatformTools({
    ...identity(),
    workspaceRole: "owner",
    platformRole: "admin",
    agentEntitled: true,
  });
  expect("readAdminOverview" in tools).toBe(true);
  if (!("readAdminOverview" in tools)) {
    throw new Error("admin tool unavailable");
  }
  expect(
    await afterRequest(expect, () => invoke(tools.readAdminOverview))
  ).toEqual({
    ok: true,
    overview: { members: 1 },
  });
  m.failCommit = true;
  expect(
    await afterRequest(expect, () => invoke(tools.readAdminOverview))
  ).toMatchObject({ ok: false, code: "read_failed" });
});

it("a workspace owner without a platform role never receives the admin read tool", () => {
  const tools = createPlatformTools({
    ...identity(),
    workspaceRole: "owner",
    platformRole: null,
    agentEntitled: true,
  });
  expect("readAdminOverview" in tools).toBe(false);
  expect(m.admin).not.toHaveBeenCalled();
});
