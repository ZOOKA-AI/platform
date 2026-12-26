import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workflowGraph } from "@/lib/integrations/n8n/workflow-graph";
import {
  type InboxItem,
  inboxKey,
  markRead,
  mergeInbox,
  parseSettings,
} from "@/lib/notifications/inbox";
import { isolatedHtml } from "@/lib/studio/isolated-html";

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  execute: vi.fn(),
  personal: vi.fn(),
  scope: vi.fn(),
  overview: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: mocks.context }));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderScope: mocks.scope,
}));
vi.mock("@/lib/db/queries", () => ({ db: { execute: mocks.execute } }));
vi.mock("@/lib/integrations/personal-store", () => ({
  listPersonalIntegrationConnections: mocks.personal,
}));
vi.mock("@/lib/integrations/db-phase", () => ({
  integrationDbPhases: (actor: unknown) => actor,
}));
vi.mock("@/lib/integrations/n8n/admin-overview", () => ({
  buildN8nAdminOverview: mocks.overview,
}));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "ar" }));
vi.mock("next/navigation", () => ({
  redirect: (href: string) => {
    throw new Error(href);
  },
}));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({ isGuest: true }),
}));

import AutomationPage from "@/app/(chat)/workspace/n8n-automation/page";
import { GET } from "@/app/api/notifications/inbox/route";
import { AgentHub } from "@/components/workspace/agent-hub";
import { WorkflowInspector } from "@/components/workspace/workflow-inspector";
import { WorkspaceBuilder } from "@/components/workspace/workspace-builder";

const member = {
  user: { type: "regular", id: "member" },
  organizationId: "workspace",
  role: "member",
  workspace: { name: "QA" },
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.mockResolvedValue(member);
  mocks.scope.mockImplementation((_org, work) => work());
  mocks.execute.mockResolvedValue([]);
  mocks.personal.mockResolvedValue([]);
});

describe("workspace inbox", () => {
  it.each([null, { ...member, user: { type: "guest" } }])(
    "rejects missing and guest identities before data access",
    async (context) => {
      mocks.context.mockResolvedValue(context);
      expect((await GET()).status).toBe(401);
      expect(mocks.scope).not.toHaveBeenCalled();
    }
  );
  it("scopes each read and returns only the fields needed for display", async () => {
    const stamp = new Date("2026-01-02T00:00:00Z");
    mocks.execute
      .mockResolvedValueOnce([
        {
          id: "first",
          title: "Task",
          status: "completed",
          stamp,
          payload: "private",
        },
      ])
      .mockResolvedValueOnce([
        {
          id: "second",
          title: "Review",
          stamp: new Date("2026-01-03T00:00:00Z"),
          reason: "private",
        },
      ]);
    mocks.personal.mockResolvedValue([
      {
        connectionId: "private",
        providerId: "drive",
        status: "expired",
        accountEmail: "private",
        lastError: "private",
      },
      { providerId: "ok", status: "connected" },
    ]);
    const response = await GET();
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.scope).toHaveBeenCalledTimes(3);
    for (const args of mocks.scope.mock.calls) {
      expect(args).toEqual(["workspace", expect.any(Function), "member"]);
    }
    expect(mocks.personal).toHaveBeenCalledWith({
      organizationId: "workspace",
      userId: "member",
    });
    const data = await response.json();
    expect(JSON.stringify(data)).not.toContain("private");
    expect(data.items.map((row: InboxItem) => row.state)).toEqual([
      "pending",
      "completed",
      "expired",
    ]);
    expect(data.unavailable).toEqual([]);
  });
  it("distinguishes an incomplete inbox from an empty result", async () => {
    mocks.personal.mockRejectedValue(new Error("private"));
    const data = await (await GET()).json();
    expect(data.unavailable).toEqual(["integration"]);
    expect(JSON.stringify(data)).not.toContain("private");
    mocks.execute.mockRejectedValue(new Error("no data"));
    expect((await GET()).status).toBe(503);
  });
  it("keeps device preferences isolated, reversible and bounded", () => {
    expect(
      new Set([inboxKey("a", "b"), inboxKey("a", "c"), inboxKey("b", "a")]).size
    ).toBe(3);
    const settings = parseSettings('{"read":[0,"a"],"muted":["other","task"]}');
    expect(settings).toEqual({ read: ["a"], muted: ["task"] });
    const updated = markRead(settings, ["b", "b", "a"]);
    expect(updated.read).toEqual(["b", "a"]);
    expect(markRead(updated, ["b"], false)).toEqual(settings);
    expect(
      markRead(
        updated,
        Array.from({ length: 405 }, (_, n) => String(n))
      ).read.length
    ).toBe(300);
    expect(parseSettings("{").read).toEqual([]);
    const row: InboxItem = {
      id: "same",
      state: "failed",
      category: "task",
      date: null,
      title: "Review",
    };
    expect(mergeInbox([row, row])).toEqual([row]);
  });
});

describe("integrated surfaces", () => {
  it("sends users to existing work, model and browser routes and does not invent a connected status", () => {
    const html = renderToStaticMarkup(
      createElement(AgentHub, { lang: "ar", canManage: false })
    );
    for (const link of [
      "/?mode=work",
      "/?panel=models",
      "/workspace/agent-browser-planner",
      "/workspace/video",
      "/workspace/live",
      "/workspace/app-builder",
      "/workspace/commander",
      "/settings/integrations",
    ]) {
      expect(html).toContain(`href="${link}"`);
    }
    expect(html).not.toContain("متصل");
  });
  it("keeps preview inert and includes real workspace save controls", () => {
    const html = renderToStaticMarkup(
      createElement(WorkspaceBuilder, {
        lang: "en",
        organizationId: "workspace",
      })
    );
    expect(html).toContain('sandbox=""');
    expect(html).toContain("Save to workspace");
    expect(html).toContain("Download HTML");
    expect(isolatedHtml("<h1>Title</h1>")).toContain("default-src 'none'");
  });
  it("checks the workspace role before contacting n8n", async () => {
    await expect(AutomationPage()).rejects.toThrow("/workspace/home");
    mocks.context.mockResolvedValue({
      ...member,
      role: "owner",
      user: { type: "guest" },
    });
    await expect(AutomationPage()).rejects.toThrow("/login");
    expect(mocks.overview).not.toHaveBeenCalled();
  });
  it("does not claim a connection when an admin has no configuration", async () => {
    mocks.context.mockResolvedValue({ ...member, role: "admin" });
    mocks.overview.mockResolvedValue({ stage: "not_configured" });
    expect(renderToStaticMarkup(await AutomationPage())).toContain("لم يُربط");
    expect(mocks.overview).toHaveBeenCalledWith(
      "workspace",
      expect.any(Date),
      { organizationId: "workspace", userId: "member" },
      true
    );
  });
  it("maps actual edges without exposing custom expressions, parameters or provider data", () => {
    const graph = workflowGraph({
      nodes: [
        {
          name: "private",
          type: "n8n-nodes-base.gmail",
          parameters: { value: "private" },
        },
        {
          name: "target",
          type: "private.node",
          credentials: { key: "private" },
          disabled: true,
        },
      ],
      connections: {
        private: { main: [[{ node: "target" }, { node: "target" }]] },
        target: { main: [[{ node: "private" }]] },
      },
    });
    expect(graph?.nodes).toEqual([
      { index: 0, kind: "gmail", disabled: false, next: [1] },
      { index: 1, kind: "custom", disabled: true, next: [0] },
    ]);
    expect(JSON.stringify(graph)).not.toContain("private");
    const html = renderToStaticMarkup(
      createElement(WorkflowInspector, {
        ar: false,
        workflows: [
          {
            id: "w",
            name: "Test",
            active: false,
            updatedAt: null,
            deepLink: "https://example.test/workflow/w",
            graph,
          },
        ],
        available: false,
        executions: [],
      })
    );
    expect(html).toContain("Execution log unavailable");
    expect(html).toContain("gmail");
  });
  it("handles missing and oversized graphs without inventing links", () => {
    expect(workflowGraph({})).toBeNull();
    expect(
      workflowGraph({ nodes: [{ name: "a" }, { name: "a" }], connections: {} })
    ).toBeNull();
    const graph = workflowGraph({
      nodes: Array.from({ length: 81 }, (_, n) => ({ name: String(n) })),
      connections: { "0": { main: [[{ node: "80" }]] } },
    });
    expect(graph?.truncated).toBe(true);
    expect(graph?.nodes).toHaveLength(80);
    expect(graph?.nodes[0].next).toEqual([]);
  });
});
