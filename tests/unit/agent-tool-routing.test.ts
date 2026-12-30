import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_GMAIL_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
} from "@/lib/integrations/google-drive/token-response";

const getGoogleDriveAccessToken = vi.fn(
  async (
    _org: string,
    _runDb: unknown,
    _scope: string
  ): Promise<string | null> => "google-token"
);
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleDriveAccessToken: (org: string, runDb: unknown, scope: string) =>
    getGoogleDriveAccessToken(org, runDb, scope),
}));
const buildN8nAdminOverview = vi.fn();
vi.mock("@/lib/integrations/n8n/admin-overview", () => ({
  buildN8nAdminOverview: (org: string) => buildN8nAdminOverview(org),
}));
vi.mock("@/lib/integrations/n8n/store", () => ({ getN8nCredentials: vi.fn() }));
vi.mock("@/lib/agents/worker-credentials", () => ({
  resolveWorkspaceCredential: vi.fn(),
}));

interface Exec {
  execute: (
    input: unknown,
    options: unknown
  ) => Promise<Record<string, unknown>>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  getGoogleDriveAccessToken.mockClear();
  buildN8nAdminOverview.mockReset();
});

interface C {
  type: string;
  id?: string;
  delta?: string;
  toolCallId?: string;
}
async function chunks(
  input: C[],
  transform: TransformStream<C, C>
): Promise<C[]> {
  const out: C[] = [];
  const writer = transform.writable.getWriter();
  const reader = transform.readable.getReader();
  const reading = (async () => {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      out.push(value);
    }
  })();
  for (const c of input) {
    await writer.write(c);
  }
  await writer.close();
  await reading;
  return out;
}

describe("working notes never reach the chat", () => {
  it("drops text in a step that ends in a tool call, keeps the tool call and the final answer", async () => {
    const { holdToolStepText } = await import(
      "@/lib/ai/stream/hold-tool-step-text"
    );
    const out = await chunks(
      [
        { type: "start-step" },
        { type: "text-start", id: "a" },
        {
          type: "text-delta",
          id: "a",
          delta:
            "There was an error in the previous turn. I need to call searchGoogleDrive",
        },
        { type: "text-end", id: "a" },
        { type: "tool-input-start", id: "t1" },
        { type: "tool-call", toolCallId: "t1" },
        { type: "finish-step" },
        { type: "start-step" },
        { type: "text-start", id: "b" },
        { type: "text-delta", id: "b", delta: "Here are your files." },
        { type: "text-end", id: "b" },
        { type: "finish-step" },
        { type: "finish" },
      ],
      holdToolStepText<C>()
    );
    const text = out.filter((c) => c.type === "text-delta").map((c) => c.delta);
    expect(text).toEqual(["Here are your files."]);
    expect(out.some((c) => c.type === "tool-call")).toBe(true);
    expect(JSON.stringify(out)).not.toContain("previous turn");
  });

  it("text after a tool call in the same step is dropped too; a plain answer is untouched", async () => {
    const { holdToolStepText } = await import(
      "@/lib/ai/stream/hold-tool-step-text"
    );
    const out = await chunks(
      [
        { type: "start-step" },
        { type: "tool-call", toolCallId: "t1" },
        { type: "text-delta", id: "a", delta: "note" },
        { type: "finish-step" },
        { type: "start-step" },
        { type: "text-delta", id: "b", delta: "answer" },
        { type: "finish" },
      ],
      holdToolStepText<C>()
    );
    expect(
      out.filter((c) => c.type === "text-delta").map((c) => c.delta)
    ).toEqual(["answer"]);
  });

  it("is applied on the server for Agent runs, and the prompt no longer asks for a plan first", () => {
    const route = readFileSync(
      join(process.cwd(), "app/api/chat/route.ts"),
      "utf8"
    );
    expect(route).toMatch(
      /experimental_transform: agentAccessAuthorized\s*\?\s*\(\) => holdToolStepText<TextStreamPart<ToolSet>>\(\)/
    );
    expect(route).not.toContain(
      "briefly state your understanding and intended next step"
    );
    expect(route).toContain(
      "Do not write a plan, your reasoning or notes about earlier turns in the reply"
    );
  });
});

describe("tool routing names only real tools", () => {
  it("every dedicated tool and every tool named in the routing prompt exists", async () => {
    const { DEDICATED_TOOLS, createConnectorTools } = await import(
      "@/lib/ai/tools/connectors"
    );
    const { createGmailTools } = await import("@/lib/ai/tools/google-gmail");
    const { createGoogleDriveTools } = await import(
      "@/lib/ai/tools/google-drive"
    );
    const { createN8nTools } = await import("@/lib/ai/tools/n8n");
    const { createCalendarTools } = await import(
      "@/lib/ai/tools/google-calendar"
    );
    const github = readFileSync(
      join(process.cwd(), "lib/ai/tools/github.ts"),
      "utf8"
    );
    const ads = readFileSync(
      join(process.cwd(), "lib/ai/tools/google-ads.ts"),
      "utf8"
    );
    const real = new Set([
      ...Object.keys(createConnectorTools("org")),
      ...Object.keys(createGmailTools("org")),
      ...Object.keys(createGoogleDriveTools("org")),
      ...Object.keys(createN8nTools("org")),
      ...Object.keys(createCalendarTools("org")),
      ...[...github.matchAll(/^\s+(\w+): tool\(/gm)].map((m) => m[1]),
      ...[...ads.matchAll(/^\s+(\w+): tool\(/gm)].map((m) => m[1]),
    ]);
    for (const [provider, tools] of Object.entries(DEDICATED_TOOLS)) {
      for (const name of tools) {
        expect(real.has(name), `${provider} → ${name}`).toBe(true);
      }
    }
    const route = readFileSync(
      join(process.cwd(), "app/api/chat/route.ts"),
      "utf8"
    );
    const routing = route.slice(
      route.indexOf("Tool routing ("),
      route.indexOf("Tool routing (") + 700
    );
    for (const name of [
      "listGitHubRepos",
      "listCalendarEvents",
      "listGoogleDriveFiles",
      "listVercelProjects",
      "getGmailAccount",
      "listN8nWorkflows",
      "testConnectorConnection",
    ]) {
      expect(routing).toContain(name);
      expect(real.has(name), name).toBe(true);
    }
  });

  it("runConnectorRead tells the model which tool to call instead", async () => {
    const { createConnectorTools } = await import("@/lib/ai/tools/connectors");
    const tools = createConnectorTools("org") as unknown as {
      runConnectorRead: Exec & { description?: string };
    };
    expect(tools.runConnectorRead.description).toContain(
      "gmail → getGmailAccount"
    );
    expect(tools.runConnectorRead.description).toContain(
      "google_drive → listGoogleDriveFiles"
    );
    const result = await tools.runConnectorRead.execute(
      { providerId: "vercel", operationId: "list" },
      {}
    );
    expect(result.code).toBe("use_dedicated_tool");
    expect(String(result.error)).toContain("listVercelProjects");
  });
});

describe("reads stay metadata-only and inside the calling workspace", () => {
  it("getGmailAccount reads the profile only, never a message", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            emailAddress: "owner@example.com",
            messagesTotal: 10,
          }),
          { status: 200 }
        )
    );
    vi.stubGlobal("fetch", fetchMock);
    const { createGmailTools } = await import("@/lib/ai/tools/google-gmail");
    const tools = createGmailTools("org-A") as unknown as {
      getGmailAccount: Exec;
    };
    const result = await tools.getGmailAccount.execute({}, {});
    expect(result).toMatchObject({
      ok: true,
      emailAddress: "owner@example.com",
    });
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls).toEqual([
      "https://gmail.googleapis.com/gmail/v1/users/me/profile",
    ]);
    expect(getGoogleDriveAccessToken).toHaveBeenCalledWith(
      "org-A",
      expect.any(Function),
      GOOGLE_GMAIL_SCOPE
    );
  });

  it("listGoogleDriveFiles asks for 3 names by default, metadata fields only", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            files: [
              { id: "1", name: "a", mimeType: "x" },
              { id: "2", name: "b", mimeType: "x" },
              { id: "3", name: "c", mimeType: "x" },
            ],
          }),
          { status: 200 }
        )
    );
    vi.stubGlobal("fetch", fetchMock);
    const { createGoogleDriveTools } = await import(
      "@/lib/ai/tools/google-drive"
    );
    const tools = createGoogleDriveTools("org-B") as unknown as {
      listGoogleDriveFiles: Exec;
    };
    const result = await tools.listGoogleDriveFiles.execute({}, {});
    const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
    expect(url.searchParams.get("pageSize")).toBe("3");
    expect(url.searchParams.get("orderBy")).toBe("modifiedTime desc");
    expect(url.searchParams.get("fields")).toBe(
      "files(id,name,mimeType,modifiedTime),nextPageToken"
    );
    expect(url.pathname).not.toContain("export");
    expect((result.files as unknown[]).length).toBe(3);
    expect(getGoogleDriveAccessToken).toHaveBeenCalledWith(
      "org-B",
      expect.any(Function),
      GOOGLE_DRIVE_SCOPE
    );
  });

  it("stops every Google operation before provider I/O when its permission is missing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { createCalendarTools } = await import(
      "@/lib/ai/tools/google-calendar"
    );
    const { createGmailTools } = await import("@/lib/ai/tools/google-gmail");
    const { createGoogleDriveTools } = await import(
      "@/lib/ai/tools/google-drive"
    );
    const tools = {
      ...createCalendarTools("org"),
      ...createGmailTools("org"),
      ...createGoogleDriveTools("org"),
    } as unknown as Record<string, Exec>;
    const range = { from: "2026-12-08", to: "2026-12-09" };
    const cases: [string, object, string][] = [
      ["getGmailAccount", {}, GOOGLE_GMAIL_SCOPE],
      [
        "sendGmailMessage",
        { to: "test@example.invalid", subject: "Test", body: "Test" },
        GOOGLE_GMAIL_SEND_SCOPE,
      ],
      ["listGoogleDriveFiles", {}, GOOGLE_DRIVE_SCOPE],
      ["searchGoogleDrive", { query: "document" }, GOOGLE_DRIVE_SCOPE],
      ["readGoogleDriveFile", { fileId: "example" }, GOOGLE_DRIVE_SCOPE],
      ["listCalendarEvents", range, GOOGLE_CALENDAR_SCOPE],
      [
        "createCalendarEvent",
        { start: range.from, end: range.to, summary: "Test" },
        GOOGLE_CALENDAR_SCOPE,
      ],
    ];
    for (const [name, input, scope] of cases) {
      getGoogleDriveAccessToken.mockResolvedValueOnce(null);
      expect(await tools[name].execute(input, {})).toHaveProperty("error");
      expect(getGoogleDriveAccessToken).toHaveBeenLastCalledWith(
        "org",
        expect.any(Function),
        scope
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("listN8nWorkflows reads the calling workspace's scoped overview and never runs anything", async () => {
    buildN8nAdminOverview.mockResolvedValue({
      stage: "healthy",
      probeError: null,
      workflows: [
        {
          id: "w1",
          name: "Support",
          active: true,
          updatedAt: "t",
          deepLink: "x",
        },
        {
          id: "w2",
          name: "Backup",
          active: false,
          updatedAt: "t",
          deepLink: "y",
        },
      ],
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { createN8nTools } = await import("@/lib/ai/tools/n8n");
    const tools = createN8nTools("org-C") as unknown as {
      listN8nWorkflows: Exec;
    };
    const result = await tools.listN8nWorkflows.execute({}, {});
    expect(buildN8nAdminOverview).toHaveBeenCalledWith("org-C");
    expect(result).toMatchObject({
      ok: true,
      workflowCount: 2,
      activeWorkflowCount: 1,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("listN8nWorkflows reports a failed probe instead of an empty success", async () => {
    buildN8nAdminOverview.mockResolvedValue({
      stage: "configured",
      probeError: "401",
      workflows: [],
    });
    const { createN8nTools } = await import("@/lib/ai/tools/n8n");
    const tools = createN8nTools("org-C") as unknown as {
      listN8nWorkflows: Exec;
    };
    expect(await tools.listN8nWorkflows.execute({}, {})).toMatchObject({
      ok: false,
      error: "401",
    });
  });
});
