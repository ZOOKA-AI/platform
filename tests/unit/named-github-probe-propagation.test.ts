import { describe, expect, test, vi } from "vitest";
import { connectorActorPhase } from "../support/connector-actor";
import { requireTestMethod } from "./require-test-fixture";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const USER = "aaaaaaaa-1111-4111-8111-111111111111";

const state = vi.hoisted(() => ({
  created: [] as Record<string, unknown>[],
  credential: ["private", "sample", "value"].join("-"),
}));

vi.mock("@/lib/agents/command-center", () => ({
  createTask: async (input: Record<string, unknown>) => {
    state.created.push(input);
    return { ...input, id: "task-1", status: "pending" };
  },
  getTask: async () => null,
  listTasks: async () => [],
}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderTenant: (handler: unknown) => handler,
  withCommanderScope: async (
    _organizationId: string,
    work: () => Promise<unknown>
  ) => work(),
}));
vi.mock("@/lib/agents/auth", () => ({
  resolveCaller: async () => ({
    kind: "owner",
    userId: "aaaaaaaa-1111-4111-8111-111111111111",
  }),
  canManage: () => true,
  callerOrganizationId: () => "11111111-1111-4111-8111-111111111111",
  badRequest: (error: string) => Response.json({ error }, { status: 400 }),
  unauthorized: () => Response.json({ error: "unauthorized" }, { status: 401 }),
  json: (body: unknown, status = 200) => Response.json(body, { status }),
}));
vi.mock("@/lib/agents/executor-liveness", () => ({
  liveExecutorCount: async () => 1,
}));
vi.mock("@/lib/agents/worker", () => ({ executionReport: async () => null }));
// The emergency-stop guard (#456) reads the decision log; this test is about payload propagation.
vi.mock("@/lib/agents/emergency", () => ({
  isEmergencyStopped: async () => false,
}));
vi.mock("@/lib/agents/worker-credentials", () => ({
  resolveNamedWorkspaceCredential: async (
    organizationId: string,
    name: string,
    userId: string
  ) =>
    organizationId === ORG && name === "GITHUB_KEY" && userId === USER
      ? { ok: true, token: state.credential, source: "personal" }
      : {
          ok: false,
          error: "credential_missing",
          detail: "Workspace secret not found.",
        },
  resolveWorkspaceCredential: async () => ({
    ok: false,
    error: "not_connected",
    detail: "Not connected.",
  }),
  resolvePlatformCredential: () => ({
    ok: false,
    error: "platform_credential_not_enabled",
    detail: "Disabled.",
  }),
}));

import { POST } from "@/app/api/agents/tasks/route";
import { toolPayloadFor } from "@/lib/agents/tool-payload";
import {
  githubRepoInspect,
  githubRepoProbe,
} from "@/lib/agents/worker-tools/github-inspect";
import { createCommanderTools } from "@/lib/ai/tools/commander";

const payload = {
  tool: "github_repo_probe" as const,
  repo: "zooka-ai/chatbot",
  secretName: "GITHUB_KEY",
};
const request = (body: unknown) =>
  new Request("http://localhost/api/agents/tasks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("named GitHub probe task propagation", () => {
  test("API and chat preserve the declared secret name, not credential fields", async () => {
    const body = {
      title: "Check access",
      instruction: "Check access to the repository",
      payload,
    };
    expect(
      (await POST(request({ ...body, displayedOrganizationId: OTHER_ORG })))
        .status
    ).toBe(409);
    expect(
      (await POST(request({ ...body, displayedOrganizationId: ORG }))).status
    ).toBe(201);
    expect(state.created.at(-1)).toMatchObject({
      organizationId: ORG,
      actorUserId: USER,
      payload,
    });
    expect(
      (
        await POST(
          request({
            ...body,
            displayedOrganizationId: ORG,
            payload: { ...payload, token: "x" },
          })
        )
      ).status
    ).toBe(400);
    expect(
      (
        await POST(
          request({
            ...body,
            displayedOrganizationId: ORG,
            payload: { ...payload, secretName: "bad-name" },
          })
        )
      ).status
    ).toBe(400);

    const chat = createCommanderTools({
      organizationId: ORG,
      userId: USER,
      canManage: true,
      agentAccessAuthorized: true,
    });
    const result = await requireTestMethod(chat.createExecutionTask, "execute")(
      body,
      {
        toolCallId: "probe",
        messages: [],
      } as never
    );
    expect(result).toMatchObject({ ok: true, status: "pending" });
    expect(state.created.at(-1)).toMatchObject({
      organizationId: ORG,
      actorUserId: USER,
      payload,
    });
  });

  test("scheduler payload reaches the separate probe, without echoing errors or response content", async () => {
    const taskPayload = toolPayloadFor(payload.tool, payload);
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBe(
        ["Bearer", state.credential].join(" ")
      );
      expect(init?.redirect).toBe("error");
      return Response.json({ description: state.credential });
    }) as unknown as typeof fetch;
    const context = (organizationId: string, fetcher: typeof fetch) => ({
      organizationId,
      agentId: "agent",
      actor: { organizationId, userId: USER },
      runDb: connectorActorPhase(organizationId, USER),
      payload: taskPayload,
      signal: new AbortController().signal,
      fetchImpl: fetcher,
    });
    const run = (organizationId: string, fetcher: typeof fetch) =>
      githubRepoProbe.run(context(organizationId, fetcher));
    const result = await run(ORG, fetchImpl);
    expect(result).toMatchObject({ ok: true, evidence: { accessible: true } });
    expect(JSON.stringify(result)).not.toContain(state.credential);
    expect((await run(OTHER_ORG, fetchImpl)).ok).toBe(false);
    expect(
      JSON.stringify(
        await run(ORG, async () => {
          throw new Error(state.credential);
        })
      )
    ).not.toContain(state.credential);
    const inspection = await githubRepoInspect.run(context(ORG, fetchImpl));
    expect(inspection).toMatchObject({
      ok: false,
      error: "named_secret_not_supported",
    });
  });
});
