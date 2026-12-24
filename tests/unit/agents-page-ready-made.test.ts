import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

const h = vi.hoisted(() => ({
  registerAgent: vi.fn(),
  updateAgentConfig: vi.fn(),
  resolveCaller: vi.fn(),
  canManage: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/command-center", () => ({
  INSPECTOR_SLUG_PREFIX: "zooka-inspector-",
  registerAgent: h.registerAgent,
  updateAgentConfig: h.updateAgentConfig,
}));
vi.mock("@/lib/agents/auth", () => ({
  resolveCaller: h.resolveCaller,
  canManage: h.canManage,
  callerOrganizationId: (caller: { organizationId: string }) =>
    caller.organizationId,
  json: (body: unknown, status = 200) => Response.json(body, { status }),
  unauthorized: () => Response.json({ error: "unauthorized" }, { status: 401 }),
  forbidden: (reason: string) =>
    Response.json({ error: "forbidden", reason }, { status: 403 }),
  badRequest: (reason: string) =>
    Response.json({ error: "bad_request", reason }, { status: 400 }),
}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderTenant: (handler: (request: Request) => Promise<Response>) =>
    handler,
}));

import { POST } from "@/app/api/agents/registry/from-template/route";
import { runTaskTitle, runToolFor, templateOf } from "@/lib/agents/agent-run";
import { AGENT_TEMPLATES } from "@/lib/agents/agent-templates";
import { isKnownTool } from "@/lib/agents/agent-tools";
import { isSystemAgent } from "@/lib/agents/agent-visibility";
import { createAgentFromTemplate } from "@/lib/agents/create-from-template";
import { toolForTask } from "@/lib/agents/scheduler";

afterEach(() => vi.clearAllMocks());

describe("ready-made agents", () => {
  test("every template's tools are real worker tools and include its run tool", () => {
    assert.ok(AGENT_TEMPLATES.length >= 4);
    for (const template of AGENT_TEMPLATES) {
      for (const tool of template.allowedTools) {
        assert.ok(isKnownTool(tool), `${template.id}: ${tool}`);
      }
      assert.ok(template.allowedTools.includes(template.runTool), template.id);
      assert.ok(
        template.name.ar.length > 1 && template.description.ar.length > 1,
        template.id
      );
    }
  });

  test("the Run button's task makes the worker pick the template's own tool", () => {
    for (const template of AGENT_TEMPLATES) {
      const agent = {
        slug: `${template.id}-a1b2c3`,
        displayName: template.name.ar,
        allowedTools: template.allowedTools,
        status: "active",
      };
      assert.equal(templateOf(agent)?.id, template.id);
      const tool = runToolFor(agent);
      assert.equal(tool, template.runTool);
      const title = runTaskTitle(agent, tool as string);
      assert.ok(title.length >= 3 && title.length <= 120);
      const picked = toolForTask(
        {
          id: "t",
          organizationId: "o",
          createdAt: new Date(0),
          payload: null,
          title,
          instruction: template.instructions,
        },
        { tool: "github_repo_inspect" } as never
      );
      assert.equal(picked, template.runTool, template.id);
    }
  });

  test("an agent with no tools has nothing to run; a custom one runs a read tool first", () => {
    assert.equal(
      runToolFor({
        slug: "x",
        displayName: "X",
        allowedTools: [],
        status: "active",
      }),
      null
    );
    assert.equal(
      runToolFor({
        slug: "x",
        displayName: "X",
        allowedTools: null,
        status: "active",
      }),
      null
    );
    assert.equal(
      runToolFor({
        slug: "custom",
        displayName: "Custom",
        allowedTools: ["project_document_create", "connector_catalog"],
        status: "active",
      }),
      "connector_catalog"
    );
  });

  test("internal probe, test and runner identities are hidden by default; customer agents are not", () => {
    for (const agent of [
      { slug: "recovery-probe", displayName: "Recovery Probe" },
      { slug: "recovery-probe-b", displayName: "Recovery Probe B" },
      { slug: "zooka-test-agent", displayName: "ZOOKA Test Agent" },
      { slug: "zooka-runner", displayName: "ZOOKA Runner" },
      { slug: "zooka-inspector-org1", displayName: "Inspector" },
    ]) {
      assert.equal(isSystemAgent(agent), true, agent.slug);
    }
    for (const agent of [
      { slug: "writer-a1b2c3", displayName: "الكاتب" },
      { slug: "sales-helper", displayName: "Sales helper", role: "worker" },
      { slug: "deploy-watch-ff00aa", displayName: "مراقب النشر" },
    ]) {
      assert.equal(isSystemAgent(agent), false, agent.slug);
    }
  });
});

describe("createAgentFromTemplate", () => {
  test("registers the agent and gives it the template's tools and instructions, never the key", async () => {
    h.registerAgent.mockResolvedValue({
      agent: { id: "agent-1", slug: "writer-abc123", displayName: "الكاتب" },
      key: "never-returned",
    });
    h.updateAgentConfig.mockResolvedValue({ id: "agent-1" });
    const result = await createAgentFromTemplate({
      organizationId: "org-1",
      templateId: "writer",
    });
    assert.equal(result.ok, true);
    assert.equal(JSON.stringify(result).includes("never-returned"), false);
    const registered = h.registerAgent.mock.calls[0][0];
    assert.equal(registered.organizationId, "org-1");
    assert.match(registered.slug, /^writer-[0-9a-f]{6}$/);
    const patch = h.updateAgentConfig.mock.calls[0][0];
    assert.equal(patch.organizationId, "org-1");
    assert.deepEqual(
      patch.patch.allowedTools,
      AGENT_TEMPLATES.find((t) => t.id === "writer")?.allowedTools
    );
  });

  test("an unknown template creates nothing", async () => {
    const result = await createAgentFromTemplate({
      organizationId: "org-1",
      templateId: "nope",
    });
    assert.deepEqual(result, { ok: false, error: "unknown_template" });
    assert.equal(h.registerAgent.mock.calls.length, 0);
  });
});

describe("POST /api/agents/registry/from-template", () => {
  const post = (body: unknown) =>
    POST(
      new Request("https://zooka.test/api/agents/registry/from-template", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    );

  test("signed-out callers are refused", async () => {
    h.resolveCaller.mockResolvedValue(null);
    assert.equal((await post({ templateId: "writer" })).status, 401);
  });

  test("members cannot add agents", async () => {
    h.resolveCaller.mockResolvedValue({
      kind: "member",
      organizationId: "org-1",
    });
    h.canManage.mockReturnValue(false);
    assert.equal((await post({ templateId: "writer" })).status, 403);
    assert.equal(h.registerAgent.mock.calls.length, 0);
  });

  test("an unknown template id is a bad request", async () => {
    h.resolveCaller.mockResolvedValue({
      kind: "owner",
      organizationId: "org-1",
    });
    h.canManage.mockReturnValue(true);
    assert.equal((await post({ templateId: "spend-money" })).status, 400);
    assert.equal(h.registerAgent.mock.calls.length, 0);
  });

  test("an owner adds the agent in their own workspace", async () => {
    h.resolveCaller.mockResolvedValue({
      kind: "owner",
      organizationId: "org-7",
    });
    h.canManage.mockReturnValue(true);
    h.registerAgent.mockResolvedValue({
      agent: { id: "a", slug: "readiness-000000", displayName: "x" },
      key: "k",
    });
    h.updateAgentConfig.mockResolvedValue({ id: "a" });
    const response = await post({ templateId: "readiness" });
    assert.equal(response.status, 201);
    assert.equal(h.registerAgent.mock.calls[0][0].organizationId, "org-7");
  });
});
