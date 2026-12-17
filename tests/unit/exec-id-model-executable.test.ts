import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { tool } from "ai";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

const { auditRead, transaction } = vi.hoisted(() => ({
  auditRead: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => ({
  db: { execute: auditRead, transaction },
}));
vi.mock("@/lib/integrations/catalog", () => ({
  appendAudit: vi.fn(async () => undefined),
}));

describe("the model receives the real execution id", () => {
  it("adds executionId to plain-object results only", async () => {
    const { withExecutionId } = await import("@/lib/ai/execution-ledger");
    expect(withExecutionId({ ok: true }, "exe_1")).toEqual({
      ok: true,
      executionId: "exe_1",
    });
    expect(withExecutionId([1, 2], "exe_1")).toEqual([1, 2]);
    expect(withExecutionId("text", "exe_1")).toBe("text");
    expect(withExecutionId(null, "exe_1")).toBeNull();
    const stream = {
      async *[Symbol.asyncIterator]() {
        yield* [];
      },
    };
    expect(withExecutionId(stream, "exe_1")).toBe(stream);
  });

  it("the id returned to the model is the one in the ledger, and onSuccess fires only on success", async () => {
    const { createExecutionLedger } = await import("@/lib/ai/execution-ledger");
    const seen: string[] = [];
    const ledger = createExecutionLedger({
      log: () => undefined,
      onSuccess: (e) => seen.push(`${e.tool}:${e.provider}`),
    });
    const tools = ledger.wrapTools({
      listVercelProjects: { execute: async () => ({ ok: true, projects: [] }) },
      listGitHubRepos: {
        execute: async () => ({ error: "token rejected", status: 401 }),
      },
    } as never) as Record<
      string,
      { execute: (i: unknown, o: unknown) => Promise<Record<string, unknown>> }
    >;
    const out = await tools.listVercelProjects.execute(
      {},
      { toolCallId: "t1" }
    );
    await tools.listGitHubRepos.execute({}, { toolCallId: "t2" });
    const [vercel] = ledger.entries();
    expect(out.executionId).toBe(vercel.executionId);
    expect(seen).toEqual(["listVercelProjects:vercel"]);
  });

  it("a throwing onSuccess never fails the tool call", async () => {
    const { createExecutionLedger } = await import("@/lib/ai/execution-ledger");
    const ledger = createExecutionLedger({
      log: () => undefined,
      onSuccess: () => {
        throw new Error("audit down");
      },
    });
    const tools = ledger.wrapTools({
      getGmailAccount: { execute: async () => ({ ok: true }) },
    } as never) as Record<
      string,
      { execute: (i: unknown, o: unknown) => Promise<Record<string, unknown>> }
    >;
    await expect(
      tools.getGmailAccount.execute({}, { toolCallId: "t" })
    ).resolves.toMatchObject({ ok: true });
  });

  it("the tool card shows the execution id", () => {
    const card = readFileSync(
      join(process.cwd(), "components/agent/tool-execution-card.tsx"),
      "utf8"
    );
    expect(card).toContain("entry.executionId ?? entry.toolCallId");
  });
});

describe("EXECUTABLE needs a live read AND a successful tool run", () => {
  it("never from a token or a passing check alone", async () => {
    const { panelState } = await import("@/lib/agent/connector-status");
    expect(panelState({ stored: "connected" })).toBe("CONNECTED");
    expect(
      panelState({ stored: "connected", executedAt: "2026-11-29T12:30:00Z" })
    ).toBe("CONNECTED");
    expect(
      panelState({
        stored: "connected",
        probe: { state: "VERIFIED", code: "ok" },
      })
    ).toBe("VERIFIED");
    expect(
      panelState({
        stored: "connected",
        probe: { state: "VERIFIED", code: "ok" },
        executedAt: "2026-11-29T12:30:00Z",
      })
    ).toBe("EXECUTABLE");
    expect(
      panelState({
        stored: "connected",
        probe: { state: "AUTH_EXPIRED" },
        executedAt: "2026-11-29T12:30:00Z",
      })
    ).toBe("AUTH_EXPIRED");
  });

  it("Vercel and Supabase tools are attributed to their provider", async () => {
    const { providerForTool } = await import("@/lib/agent/connector-status");
    expect(providerForTool("listVercelProjects")).toBe("vercel");
    expect(providerForTool("getGmailAccount")).toBe("gmail");
    expect(providerForTool("listN8nWorkflows")).toBe("n8n");
    expect(providerForTool("listWorkspaceProjects")).toBeNull();
  });

  it("records a success at most once per workspace and provider every 10 minutes", async () => {
    const { shouldRecordToolSuccess } = await import(
      "@/lib/integrations/executable"
    );
    expect(shouldRecordToolSuccess("ws-1", "vercel", 1000)).toBe(true);
    expect(shouldRecordToolSuccess("ws-1", "vercel", 2000)).toBe(false);
    expect(shouldRecordToolSuccess("ws-2", "vercel", 2000)).toBe(true);
    expect(shouldRecordToolSuccess("ws-1", "vercel", 1000 + 10 * 60_000)).toBe(
      true
    );
  });

  it("the record carries the tool name and execution id only", async () => {
    const { recordToolSuccess } = await import("@/lib/integrations/executable");
    const { appendAudit } = await import("@/lib/integrations/catalog");
    recordToolSuccess({
      workspaceId: "ws-9",
      providerId: "github",
      userId: "u",
      tool: "listGitHubRepos",
      executionId: "exe_9",
    });
    expect(appendAudit).toHaveBeenCalledWith({
      workspaceId: "ws-9",
      providerId: "github",
      userId: "u",
      action: "tool.success",
      detail: { tool: "listGitHubRepos", executionId: "exe_9" },
    });
    recordToolSuccess({
      workspaceId: "ws-9",
      providerId: null,
      tool: "listWorkspaceProjects",
    });
    expect(appendAudit).toHaveBeenCalledTimes(1);
  });

  it("the chat route records successes and Smart Connect reads them per workspace", () => {
    const route = readFileSync(
      join(process.cwd(), "app/(chat)/api/chat/route.ts"),
      "utf8"
    );
    expect(route).toMatch(
      /onSuccess: \(entry\) =>\s+recordToolSuccess\(\{\s+workspaceId: workspaceContext\.organizationId/
    );
    const api = readFileSync(
      join(process.cwd(), "app/api/integrations/smart-connect/route.ts"),
      "utf8"
    );
    expect(api).toContain("executableProviders(context.organizationId)");
  });

  it("reads only the workspace's successful audit timestamps and isolates a failed tenant lookup", async () => {
    const { executableProviders, TOOL_SUCCESS_ACTION } = await import(
      "@/lib/integrations/executable"
    );
    const { runWithCommanderDb } = await import("@/lib/db/tenant-context");
    const workspaceId = "a86806cd-4565-41b1-b4f6-ce07fd124b6d";
    auditRead.mockResolvedValueOnce([
      { provider: "github", at: "2026-12-04T00:00:00Z" },
    ]);

    await expect(executableProviders(workspaceId)).resolves.toEqual({
      github: "2026-12-04T00:00:00.000Z",
    });
    const query = new PgDialect().sqlToQuery(auditRead.mock.calls.at(-1)?.[0]);
    expect(query.sql).toContain("where workspace_id = $1");
    expect(query.params.slice(0, 2)).toEqual([
      workspaceId,
      TOOL_SUCCESS_ACTION,
    ]);

    const scopedRead = vi
      .fn()
      .mockRejectedValueOnce(new Error("audit table unavailable"));
    transaction.mockImplementationOnce((work) => work({ execute: scopedRead }));
    await expect(
      runWithCommanderDb({}, () => executableProviders(workspaceId))
    ).resolves.toEqual({});
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(scopedRead).toHaveBeenCalledTimes(1);
    expect(auditRead).toHaveBeenCalledTimes(1);
  });

  it("keeps successful catalogue and authentication checks in the ledger without recording operation evidence", async () => {
    const { appendAudit } = await import("@/lib/integrations/catalog");
    const { createExecutionLedger } = await import("@/lib/ai/execution-ledger");
    const { recordToolSuccess } = await import("@/lib/integrations/executable");
    const workspaceId = "ledger-workspace";
    const ledger = createExecutionLedger({
      log: () => undefined,
      onSuccess: ({ provider: providerId, tool, executionId }) =>
        recordToolSuccess({
          workspaceId,
          providerId: providerId ?? null,
          tool,
          executionId,
        }),
    });
    const exampleTool = tool({
      inputSchema: z.object({ providerId: z.string() }),
      execute: async () => ({ ok: true }),
    });
    const tools = ledger.wrapTools({
      describeConnector: exampleTool,
      testConnectorConnection: exampleTool,
      verifyIntegration: exampleTool,
      listGitHubRepos: exampleTool,
    });
    vi.mocked(appendAudit).mockClear();

    for (const [toolName, definition] of Object.entries(tools)) {
      await definition.execute?.(
        { providerId: "github" },
        { toolCallId: toolName, messages: [] }
      );
    }

    expect(ledger.entries().map(({ status }) => status)).toEqual([
      "SUCCESS",
      "SUCCESS",
      "SUCCESS",
      "SUCCESS",
    ]);
    expect(appendAudit).toHaveBeenCalledTimes(1);
    expect(appendAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: "github",
        action: "tool.success",
        detail: expect.objectContaining({ tool: "listGitHubRepos" }),
      })
    );
  });

  it("reads the latest real operation independently of newer historical check events", async () => {
    const { panelState } = await import("@/lib/agent/connector-status");
    const { executableProviders } = await import(
      "@/lib/integrations/executable"
    );
    const db = new PGlite();
    const dialect = new PgDialect();
    const operationTime = new Date(Date.now() - 60 * 60_000).toISOString();
    try {
      await db.exec(`
        create table integration_audit (
          workspace_id text, provider text, action text, detail jsonb, created_at timestamptz
        );
      `);
      await db.query(
        `
        insert into integration_audit values
          ('a','github','tool.success','{"tool":"listGitHubRepos"}',$1),
          ('a','github','tool.success','{"tool":"describeConnector"}',now()),
          ('a','vercel','tool.success','{"tool":"testConnectorConnection"}',now()),
          ('a','vercel','tool.success','{"tool":"getIntegrationPlaybook"}',now()),
          ('a','vercel','tool.executed','{"tool":"listVercelProjects"}',now()),
          ('a','n8n','tool.success','{}',now()),
          ('b','vercel','tool.success','{"tool":"listVercelProjects"}',now())
        `,
        [operationTime]
      );
      auditRead.mockImplementationOnce(async (sql) => {
        const query = dialect.sqlToQuery(sql);
        return (await db.query(query.sql, query.params)).rows;
      });

      const evidence = await executableProviders("a");
      const probe = {
        stored: "connected",
        probe: { state: "VERIFIED" },
      } as const;
      expect(evidence).toEqual({ github: operationTime });
      expect(panelState({ ...probe, executedAt: evidence.vercel })).toBe(
        "VERIFIED"
      );
      expect(panelState({ ...probe, executedAt: evidence.github })).toBe(
        "EXECUTABLE"
      );
    } finally {
      await db.close();
    }
  });
});

describe("the selector names the model that actually answers", () => {
  it("availability reports the fallback, and a denied pick shows the substitute", () => {
    const api = readFileSync(
      join(process.cwd(), "app/api/models/availability/route.ts"),
      "utf8"
    );
    expect(api).toContain("fallback: GATEWAY_FALLBACK_MODEL");
    const input = readFileSync(
      join(process.cwd(), "components/multimodal-input.tsx"),
      "utf8"
    );
    expect(input).toContain("unavailable.has(selectedModel.id) && fallbackId");
    expect(input).toContain("{shownModel.name}");
  });
});
