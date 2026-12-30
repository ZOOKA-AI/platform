import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  connectorStateFrom,
  providerForTool,
  reauthorizationUrl,
  resolveProviderId,
  safeReturnPath,
} from "@/lib/agent/connector-status";
import {
  type AgentPrincipal,
  actionForTool,
  agentModeLevel,
  decide,
  enforceApprovals,
} from "@/lib/agent/permissions";
import { sectionsVisibleTo } from "@/lib/agent/platform-sections";
import {
  chatLimitMessage,
  chatLimitResponse,
} from "@/lib/ai/chat-limit-errors";
import {
  createExecutionLedger,
  describeOutput,
} from "@/lib/ai/execution-ledger";
import {
  classifyToolOutput,
  classifyToolPart,
  type ExecutionLogEntry,
} from "@/lib/ai/execution-status";
import {
  chatTextCounterState,
  MAX_CHAT_TEXT_LENGTH,
} from "@/lib/chat-input-limit";
import { requireTestFixture } from "./require-test-fixture";

describe("connector status", () => {
  test("aliases resolve to stored provider ids (no UNKNOWN PROVIDER for n8n/vercel/supabase)", () => {
    assert.equal(resolveProviderId("GitHub"), "github");
    assert.equal(resolveProviderId("Google Drive"), "google_drive");
    assert.equal(resolveProviderId("google-ads"), "google_ads");
    assert.equal(resolveProviderId("n8n"), "n8n");
    assert.equal(resolveProviderId("Vercel"), "vercel");
    assert.equal(resolveProviderId("Supabase"), "supabase");
  });
  test("HTTP status maps to a state; only a live ok is VERIFIED", () => {
    assert.equal(connectorStateFrom({ code: "ok", ok: true }), "VERIFIED");
    assert.equal(connectorStateFrom({ code: "stored" }), "CONNECTED");
    assert.equal(
      connectorStateFrom({ code: "x", httpStatus: 401 }),
      "AUTH_EXPIRED"
    );
    assert.equal(
      connectorStateFrom({ code: "x", httpStatus: 403 }),
      "PERMISSION_DENIED"
    );
    assert.equal(
      connectorStateFrom({ code: "x", httpStatus: 502 }),
      "PROVIDER_UNAVAILABLE"
    );
    assert.equal(
      connectorStateFrom({ code: "timeout" }),
      "PROVIDER_UNAVAILABLE"
    );
    assert.equal(
      connectorStateFrom({ code: "x", error: "provider returned 401" }),
      "AUTH_EXPIRED"
    );
    assert.equal(
      connectorStateFrom({ code: "ok", ok: false }),
      "TOOL_EXECUTION_FAILED"
    );
  });
  test("return path only accepts same-origin chat paths", () => {
    assert.equal(safeReturnPath("/chat/abc-123"), "/chat/abc-123");
    assert.equal(safeReturnPath("//evil.example"), null);
    assert.equal(safeReturnPath("https://evil.example/chat/x"), null);
    assert.equal(safeReturnPath("/chat/../admin"), null);
  });
  test("reauthorization goes to the official connect route and back to the chat", () => {
    assert.equal(
      reauthorizationUrl("github", "/chat/abc"),
      "/api/integrations/github/connect?returnTo=%2Fchat%2Fabc"
    );
    assert.equal(
      reauthorizationUrl("gmail", "//evil"),
      "/api/integrations/google-drive/connect?product=gmail"
    );
    assert.equal(
      reauthorizationUrl("n8n"),
      "/settings/integrations?advanced=n8n#connector-settings"
    );
  });
  test("provider for the log reads only providerId", () => {
    assert.equal(
      providerForTool("testConnectorConnection", {
        providerId: "Google Ads",
        secret: "x",
      }),
      "google_ads"
    );
  });
});

const member: AgentPrincipal = {
  userId: "u",
  workspaceRole: "member",
  platformRole: null,
  agentEntitled: true,
};

describe("agent permissions", () => {
  test("actions are classified, unknown verbs are EXECUTE", () => {
    assert.equal(actionForTool("listGitHubRepos"), "READ");
    assert.equal(actionForTool("sendGmailMessage"), "CREATE");
    assert.equal(actionForTool("deleteProject"), "DELETE");
    assert.equal(actionForTool("frobnicate"), "EXECUTE");
  });
  test("agent mode never grants admin scope; workspace owner is not a platform admin", () => {
    assert.deepEqual(decide(member, { action: "READ", scope: "admin" }), {
      allowed: false,
      reason: "platform_role_required",
    });
    assert.deepEqual(
      decide(
        { ...member, workspaceRole: "owner" },
        { action: "READ", scope: "admin" }
      ),
      {
        allowed: false,
        reason: "platform_role_required",
      }
    );
  });
  test("DELETE needs a workspace admin; writes need approval; reads do not", () => {
    assert.deepEqual(decide(member, { action: "DELETE" }), {
      allowed: false,
      reason: "workspace_role_required",
    });
    assert.deepEqual(decide(member, { action: "CREATE" }), {
      allowed: true,
      needsApproval: true,
    });
    assert.deepEqual(decide(member, { action: "READ" }), {
      allowed: true,
      needsApproval: false,
    });
    assert.deepEqual(
      decide({ ...member, agentEntitled: false }, { action: "CREATE" }),
      {
        allowed: false,
        reason: "agent_not_entitled",
      }
    );
    assert.deepEqual(
      decide(
        { ...member, agentEntitled: false },
        { action: "CREATE", requiresAgentEntitlement: false }
      ),
      { allowed: true, needsApproval: true }
    );
    assert.deepEqual(
      decide(
        { ...member, agentEntitled: false },
        { action: "DELETE", requiresAgentEntitlement: false }
      ),
      { allowed: false, reason: "workspace_role_required" }
    );
  });
  test("external actions are forced behind approval; internal drafts are not", () => {
    const run = async () => ({ ok: true });
    const { tools, tightened } = enforceApprovals({
      sendGmailMessage: { execute: run },
      publishToFacebook: { execute: run },
      runN8nWorkflow: { execute: run },
      createDocument: { execute: run },
      listGitHubRepos: { execute: run },
    });
    assert.deepEqual(tightened.sort(), [
      "publishToFacebook",
      "runN8nWorkflow",
      "sendGmailMessage",
    ]);
    assert.equal(
      (tools.createDocument as { needsApproval?: boolean }).needsApproval,
      undefined
    );
  });
  test("agent mode level is limited without acting tools", () => {
    assert.equal(
      agentModeLevel({
        requested: false,
        authorized: true,
        toolNames: ["sendGmailMessage"],
      }),
      "off"
    );
    assert.equal(
      agentModeLevel({
        requested: true,
        authorized: false,
        toolNames: ["sendGmailMessage"],
      }),
      "limited"
    );
    assert.equal(
      agentModeLevel({
        requested: true,
        authorized: true,
        toolNames: ["searchWeb", "createDocument"],
      }),
      "limited"
    );
    assert.equal(
      agentModeLevel({
        requested: true,
        authorized: true,
        toolNames: ["searchWeb", "sendGmailMessage"],
      }),
      "full"
    );
  });
  test("admin section is hidden from members and workspace owners", () => {
    assert.ok(
      !sectionsVisibleTo({
        workspaceRole: "owner",
        isPlatformAdmin: false,
      }).some((s) => s.id === "admin")
    );
    assert.ok(
      sectionsVisibleTo({
        workspaceRole: "member",
        isPlatformAdmin: true,
      }).some((s) => s.id === "admin")
    );
  });
});

describe("execution status (no PASS without a record)", () => {
  test("error outputs are never success", () => {
    assert.equal(
      classifyToolOutput({ error: "GitHub is not connected" }).status,
      "BLOCKED"
    );
    assert.equal(
      classifyToolOutput({ error: "Tavily returned 500" }).status,
      "FAILED"
    );
    assert.equal(
      classifyToolOutput({ ok: false, status: 401 }).status,
      "FAILED"
    );
    assert.equal(classifyToolOutput({ status: 403 }).status, "FAILED");
    assert.equal(classifyToolOutput(null).status, "FAILED");
    assert.equal(classifyToolOutput({ results: [] }).status, "SUCCESS");
  });
  test("a clean output without a ledger line is NOT_TESTED; approval is NEEDS_APPROVAL", () => {
    const part = {
      type: "tool-x",
      state: "output-available",
      toolCallId: "c1",
      output: { ok: true },
    };
    assert.equal(classifyToolPart(part).status, "NOT_TESTED");
    assert.equal(classifyToolPart(part, []).status, "NOT_TESTED");
    const line = {
      toolCallId: "c1",
      tool: "x",
      status: "SUCCESS",
      startedAt: "",
      durationMs: 1,
    } as ExecutionLogEntry;
    assert.equal(classifyToolPart(part, [line]).status, "SUCCESS");
    assert.equal(
      classifyToolPart({ type: "tool-x", state: "approval-requested" }).status,
      "NEEDS_APPROVAL"
    );
    assert.equal(
      classifyToolPart({ type: "tool-x", state: "output-denied" }).status,
      "BLOCKED"
    );
  });
});

describe("execution ledger", () => {
  test("records id, status, http status and code without the payload", async () => {
    const lines: Record<string, unknown>[] = [];
    const ledger = createExecutionLedger({
      context: { chatId: "c", userId: "u" },
      log: (l) => lines.push(l),
    });
    const tools = ledger.wrapTools({
      readGitHubRepository: {
        execute: async () => ({
          error: "token rejected",
          code: "auth_expired",
          status: 401,
          state: "AUTH_EXPIRED",
        }),
      },
      searchWeb: { execute: async () => ({ results: [{ title: "private" }] }) },
      boom: {
        execute: async () => {
          throw new Error("exploded");
        },
      },
    } as never) as Record<
      string,
      { execute: (i: unknown, o: unknown) => Promise<unknown> }
    >;
    await tools.readGitHubRepository.execute(
      { token: "secret" },
      { toolCallId: "t1" }
    );
    await tools.searchWeb.execute({ query: "q" }, { toolCallId: "t2" });
    await assert.rejects(tools.boom.execute({}, { toolCallId: "t3" }));
    const [gh, web, boom] = ledger.entries();
    assert.equal(gh.status, "FAILED");
    assert.equal(gh.httpStatus, 401);
    assert.equal(gh.errorCode, "auth_expired");
    assert.equal(gh.connectorState, "AUTH_EXPIRED");
    assert.equal(gh.provider, "github");
    assert.equal(web.status, "SUCCESS");
    assert.equal(boom.errorCode, "tool_threw");
    assert.equal(lines[0].userId, "u");
    assert.ok(!JSON.stringify(lines).includes("secret"));
    assert.ok(!JSON.stringify(lines).includes("private"));
  });
  test("describeOutput ignores unknown shapes", () => {
    assert.deepEqual(describeOutput("text"), {
      httpStatus: null,
      errorCode: null,
      connectorState: null,
    });
    assert.equal(describeOutput({ state: "not a state" }).connectorState, null);
  });
});

describe("chat limits and input", () => {
  test("limit messages name the real limit and never say day", () => {
    for (const kind of [
      "ip_hourly",
      "user_hourly",
      "monthly_messages",
    ] as const) {
      assert.ok(!/day|يوم/i.test(chatLimitMessage(kind, "en", { limit: 10 })));
      assert.ok(!/يوم/.test(chatLimitMessage(kind, "ar", { limit: 10 })));
    }
    const response = chatLimitResponse("user_hourly", "ar", { limit: 10 });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), "3600");
    assert.equal(
      chatLimitResponse("monthly_messages", "ar").headers.get("Retry-After"),
      null
    );
  });
  test("counter states", () => {
    assert.equal(chatTextCounterState(10), "hidden");
    assert.equal(chatTextCounterState(1500), "normal");
    assert.equal(chatTextCounterState(6600), "warning");
    assert.equal(chatTextCounterState(MAX_CHAT_TEXT_LENGTH + 1), "over");
  });
});

describe("run reports across an approval", () => {
  test("the approved call's record from the second report is shown", async () => {
    const { mergeRunReports, classifyToolPart: statusForToolPart } =
      await import("@/lib/ai/execution-status");
    const base = {
      model: { requested: "m", served: "m", provider: "p" },
      agentMode: { requested: false, active: false },
      toolsAvailable: [],
      generatedAt: "t",
    };
    const first = { ...base, executions: [] };
    const entry = {
      executionId: "exe_1",
      toolCallId: "call_1",
      tool: "createWorkspaceProject",
      status: "SUCCESS",
      startedAt: "t",
      durationMs: 30,
    };
    const second = {
      ...base,
      model: { ...base.model, served: "m2" },
      executions: [entry],
    };
    const merged = requireTestFixture(
      mergeRunReports([first, second] as never)
    );
    assert.equal(merged.model.served, "m2");
    assert.equal(merged.executions.length, 1);
    assert.equal(
      requireTestFixture(mergeRunReports([second, second] as never)).executions
        .length,
      1
    );
    assert.equal(mergeRunReports([]), undefined);
    if (typeof statusForToolPart === "function") {
      const status = statusForToolPart(
        {
          type: "tool-createWorkspaceProject",
          toolCallId: "call_1",
          state: "output-available",
          output: { ok: true },
        } as never,
        merged.executions as never
      );
      assert.equal((status as { status: string }).status, "SUCCESS");
    }
  });
});

describe("read-only tools are not put behind approval", () => {
  test("load_skill (the registered name) is a read", async () => {
    const { actionForTool, requiresHumanApproval } = await import(
      "@/lib/agent/permissions"
    );
    assert.equal(actionForTool("load_skill"), "READ");
    assert.equal(requiresHumanApproval("load_skill"), false);
    assert.equal(requiresHumanApproval("createWorkspaceProject"), true);
  });
});
