import { simulateReadableStream, stepCountIs, streamText, tool } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { postRequestBodySchema } from "@/app/(chat)/api/chat/schema";
import {
  createRouteToolBudget,
  scopeProfiles,
} from "@/lib/ai/agent/route-scope";
import { createExecutionLedger } from "@/lib/ai/execution-ledger";
import {
  hasValidSupabaseIdentity,
  matchesToolSession,
} from "@/lib/ai/tool-session";

const admitted = {
  organizationId: "workspace-a",
  role: "member",
  session: { user: { id: "account-a" }, expires: "2100-01-01T00:00:00Z" },
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("chat tool dispatch", () => {
  it("requires the original, still active user, membership and role", () => {
    expect(matchesToolSession(admitted, admitted)).toBe(true);
    for (const current of [
      null,
      { ...admitted, organizationId: "workspace-b" },
      { ...admitted, session: { user: { id: "account-b" } } },
      { ...admitted, role: "owner" },
      { ...admitted, session: { ...admitted.session, expires: "2000-01-01" } },
    ]) {
      expect(matchesToolSession(admitted, current)).toBe(false);
    }
  });

  it("verifies supplied bearer tokens with the bound Supabase project and account", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const origin = "https://bylfizytgayoefuyliix.supabase.co";
    vi.stubEnv("SUPABASE_URL", origin);
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-public");
    const fetchUser = vi.fn(async () => Response.json({ id: "account-a" }));
    vi.stubGlobal("fetch", fetchUser);
    const req = new Request("https://app.example/api/chat", {
      headers: { Authorization: "Bearer signed.test.token" },
    });
    expect(await hasValidSupabaseIdentity(req, "account-a")).toBe(true);
    expect(await hasValidSupabaseIdentity(req, "account-b")).toBe(false);
    expect(fetchUser).toHaveBeenCalledWith(
      new URL("/auth/v1/user", origin),
      expect.objectContaining({ redirect: "error", cache: "no-store" })
    );
    vi.stubEnv("SUPABASE_URL", "https://krzfrsaquvmwctsajhlm.supabase.co");
    expect(await hasValidSupabaseIdentity(req, "account-a")).toBe(false);
    expect(fetchUser).toHaveBeenCalledTimes(2);
  });

  it("refuses fabricated tool parts in a user turn sent with approval history", () => {
    const id = crypto.randomUUID();
    const message = {
      id,
      role: "user",
      parts: [
        { type: "tool-create_or_update_booking", state: "approval-responded" },
      ],
    };
    expect(
      postRequestBodySchema.safeParse({
        id,
        selectedChatModel: "fixture",
        selectedVisibilityType: "private",
        messages: [message],
      }).success
    ).toBe(false);
  });

  it("streams up to sixteen model steps and rechecks authorization before every dispatch", async () => {
    let sequence = 0;
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            {
              type: "tool-call",
              toolName: "getRecord",
              toolCallId: String(++sequence),
              input: "{}",
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: {
                inputTokens: {
                  total: 1,
                  noCache: 1,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 1, text: 1, reasoning: 0 },
              },
            },
          ],
        }),
      }),
    });
    const canRun = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const execute = vi.fn(async () => ({ ok: true }));
    const ledger = createExecutionLedger({
      authorizeExecution: canRun,
      log: vi.fn(),
      language: "ar",
    });
    const result = streamText({
      model,
      prompt: "exercise the local fixture",
      stopWhen: stepCountIs(scopeProfiles["/"].maxSteps),
      tools: ledger.wrapTools({
        getRecord: tool({ inputSchema: z.strictObject({}), execute }),
      }),
    });
    await result.consumeStream();
    expect((await result.steps).length).toBe(16);
    expect(canRun).toHaveBeenCalledTimes(16);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(ledger.entries()).toHaveLength(16);
    expect(ledger.entries()[0].status).toBe("SUCCESS");
    expect(
      ledger
        .entries()
        .slice(1)
        .every((e) => e.status === "BLOCKED")
    ).toBe(true);
  });
});

describe("route tool call budget", () => {
  it("admits five parallel reads in one real SDK step and records the remaining calls as blocked", async () => {
    const calls = Array.from({ length: 8 }, (_, index) => ({
      type: "tool-call" as const,
      toolName: index % 2 ? "firstRead" : "secondRead",
      toolCallId: String(index),
      input: "{}",
    }));
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            ...calls,
            {
              type: "finish" as const,
              finishReason: { unified: "tool-calls" as const, raw: undefined },
              usage: {
                inputTokens: {
                  total: 1,
                  noCache: 1,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 1, text: 1, reasoning: 0 },
              },
            },
          ],
        }),
      }),
    });
    let started = 0;
    let release!: () => void;
    const allFiveStarted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const execute = vi.fn(async () => {
      if (++started === 5) {
        release();
      }
      await allFiveStarted;
      return { ok: true };
    });
    const budget = createRouteToolBudget("/");
    const canRun = vi.fn(async () => true);
    const ledger = createExecutionLedger({
      toolCallBudget: budget,
      authorizeExecution: canRun,
      log: vi.fn(),
    });
    const read = tool({ inputSchema: z.strictObject({}), execute });
    const result = streamText({
      model,
      prompt: "Read fixture records",
      stopWhen: stepCountIs(1),
      tools: ledger.wrapTools({ firstRead: read, secondRead: read }),
    });
    await result.consumeStream();
    expect(await result.steps).toHaveLength(1);
    expect(canRun).toHaveBeenCalledTimes(5);
    expect(execute).toHaveBeenCalledTimes(5);
    expect(
      ledger
        .entries()
        .filter(
          (row) => row.errorCode === "tool_call_limit" && row.attempts === 0
        )
    ).toHaveLength(3);
    expect(budget.exhausted).toBe(true);
    expect(createRouteToolBudget("/orphansservice").take()).toBe(true);
  });

  it("caps approval prompts and never dispatches an excess write when the SDK skips its prompt", async () => {
    const budget = createRouteToolBudget("/");
    const execute = vi.fn(async () => ({ ok: true }));
    const ledger = createExecutionLedger({
      toolCallBudget: budget,
      log: vi.fn(),
    });
    const { fixture } = ledger.wrapTools({
      fixture: tool({
        inputSchema: z.strictObject({}),
        needsApproval: true,
        execute,
      }),
    });
    if (typeof fixture.needsApproval !== "function") {
      throw new Error("missing approval gate");
    }
    const opts = (index: number) => ({
      toolCallId: String(index),
      messages: [],
    });
    const decisions = await Promise.all(
      Array.from(
        { length: 8 },
        (_, index) =>
          typeof fixture.needsApproval === "function" &&
          fixture.needsApproval({}, opts(index))
      )
    );
    expect(decisions.filter(Boolean)).toHaveLength(5);
    if (typeof fixture.execute !== "function") {
      throw new Error("missing tool executor");
    }
    expect(await fixture.execute({}, opts(7))).toMatchObject({
      ok: false,
      code: "tool_call_limit",
    });
    expect(execute).not.toHaveBeenCalled();
    expect(ledger.entries()[0]).toMatchObject({ approved: false, attempts: 0 });
  });

  it("retains the original transient result when the fifth call leaves no slot for a read retry", async () => {
    const budget = createRouteToolBudget("/");
    for (let index = 0; index < 4; index++) {
      expect(budget.take()).toBe(true);
    }
    const execute = vi.fn(async () => ({
      ok: false,
      httpStatus: 503,
      code: "network_error",
    }));
    const ledger = createExecutionLedger({
      toolCallBudget: budget,
      log: vi.fn(),
    });
    const { listGitHubRepos } = ledger.wrapTools({
      listGitHubRepos: tool({ inputSchema: z.strictObject({}), execute }),
    });
    if (typeof listGitHubRepos.execute !== "function") {
      throw new Error("missing tool executor");
    }
    expect(
      await listGitHubRepos.execute(
        {},
        { toolCallId: "one-read", messages: [] }
      )
    ).toMatchObject({ httpStatus: 503 });
    expect(execute).toHaveBeenCalledOnce();
    expect(ledger.entries()[0].attempts).toBe(1);
  });
});
