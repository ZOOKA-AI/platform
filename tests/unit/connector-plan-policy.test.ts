import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkspaceConnectorTools } from "@/lib/ai/workspace-connector-tools";
import { getConnectorSpec } from "@/lib/integrations/connectors/registry";
import { GOOGLE_GMAIL_SCOPE } from "@/lib/integrations/google-drive/token-response";
import {
  CONNECTOR_READ_TOOLS,
  CONNECTOR_WRITE_TOOLS,
  type ConnectorToolPrincipal,
  connectorToolDecision,
  hasApprovedConnectorWriteCall,
  restrictConnectorTools,
} from "@/lib/integrations/tool-access";

const m = vi.hoisted(() => ({
  google: vi.fn(),
  tokens: vi.fn(),
  usage: vi.fn(),
  recordUsage: vi.fn(),
  audit: vi.fn(),
  phase: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: m.phase }));
vi.mock("@/lib/integrations/connectors/registry", async (original) => {
  const actual =
    await original<typeof import("@/lib/integrations/connectors/registry")>();
  return { ...actual, getConnectorSpec: vi.fn(actual.getConnectorSpec) };
});
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleDriveAccessToken: m.google,
  isGoogleDriveConfigured: () => true,
}));
vi.mock("@/lib/integrations/catalog", () => ({
  getIntegrationTokens: m.tokens,
  getIntegrationTokenBundle: async (...args: unknown[]) => {
    const tokens = await m.tokens(...args);
    return tokens
      ? {
          tokens,
          connectionId: "synthetic-connection",
          encryptedTokens: "synthetic-ciphertext",
        }
      : null;
  },
  getIntegrationUsage: m.usage,
  recordIntegrationUsage: m.recordUsage,
  appendAudit: m.audit,
  markConnectionError: vi.fn(),
}));

const principal: ConnectorToolPrincipal = {
  organizationId: "workspace-a",
  userId: "user-a",
  userType: "regular",
  workspaceRole: "owner",
  isPaid: false,
  agentAccessAuthorized: false,
};
const options = { toolCallId: "synthetic-call", messages: [] };
const json = (body: unknown) => Response.json(body);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", m.fetch);
  m.phase.mockImplementation(async (_context, work) => work());
  m.google.mockImplementation(async (organizationId, runDb) =>
    runDb(async () =>
      organizationId === principal.organizationId
        ? "synthetic-google-credential"
        : null
    )
  );
  m.tokens.mockImplementation(async (organizationId) =>
    organizationId === principal.organizationId
      ? { accessToken: "synthetic-notion-credential" }
      : null
  );
  m.usage.mockResolvedValue(0);
});
afterEach(() => vi.unstubAllGlobals());

describe("semantic connector tools on Free and paid plans", () => {
  it.each([
    { name: "Free Chat", isPaid: false, agentAccessAuthorized: false },
    { name: "paid Chat", isPaid: true, agentAccessAuthorized: false },
    {
      name: "unentitled Agent request",
      isPaid: false,
      agentAccessAuthorized: true,
    },
  ])(
    "$name exposes reads and no external mutations",
    ({ isPaid, agentAccessAuthorized }) => {
      const tools = createWorkspaceConnectorTools({
        ...principal,
        isPaid,
        agentAccessAuthorized,
      });
      expect(Object.keys(tools).sort()).toEqual(
        [...CONNECTOR_READ_TOOLS].sort()
      );
      for (const name of CONNECTOR_WRITE_TOOLS) {
        expect(tools[name]).toBeUndefined();
      }
      expect(m.fetch).not.toHaveBeenCalled();
    }
  );

  it("paid Agent keeps every classified operation and per-call approvals", () => {
    const tools = createWorkspaceConnectorTools({
      ...principal,
      isPaid: true,
      agentAccessAuthorized: true,
    });
    const exposedWrites = CONNECTOR_WRITE_TOOLS.filter(
      (name) => name !== "runN8nWorkflow"
    );
    expect(Object.keys(tools).sort()).toEqual(
      [...CONNECTOR_READ_TOOLS, ...exposedWrites].sort()
    );
    expect(tools.runN8nWorkflow).toBeUndefined();
    for (const name of exposedWrites) {
      expect(tools[name].needsApproval).toBe(true);
    }
  });

  it.each([
    null,
    { ...principal, userId: "" },
    { ...principal, organizationId: "" },
    { ...principal, userType: "guest" },
    { ...principal, workspaceRole: "viewer" },
  ])(
    "refuses missing identity and unauthorized roles before a call",
    (identity) => {
      const execute = vi.fn();
      const tools = restrictConnectorTools(
        { searchGmail: { execute }, sendGmailMessage: { execute } },
        identity
      );
      expect(tools).toEqual({});
      expect(execute).not.toHaveBeenCalled();
    }
  );

  it("does not infer a newly named get tool is a safe read", () => {
    const execute = vi.fn();
    const tools = restrictConnectorTools(
      { getAndPublish: { execute } },
      { ...principal, isPaid: true, agentAccessAuthorized: true }
    );
    expect(tools).toEqual({});
    expect(connectorToolDecision(principal, "getAndPublish")).toEqual({
      allowed: false,
      code: "connector_tool_unclassified",
    });
  });

  it("reads actual Gmail response through the authenticated workspace, ignoring forged tool identity", async () => {
    m.fetch.mockResolvedValue(
      json({
        id: "message_a",
        payload: {
          body: {
            data: Buffer.from("نص القراءة التجريبية").toString("base64url"),
          },
        },
      })
    );
    const tools = createWorkspaceConnectorTools(principal);
    const result = await tools.readGmailMessage.execute?.(
      {
        messageId: "message_a",
        organizationId: "workspace-b",
        userId: "user-b",
        isPaid: true,
        agentMode: true,
      },
      options
    );
    expect(result).toMatchObject({ body: "نص القراءة التجريبية" });
    expect(m.google).toHaveBeenCalledWith(
      "workspace-a",
      expect.any(Function),
      GOOGLE_GMAIL_SCOPE
    );
    expect(m.phase).toHaveBeenCalledWith(
      { organizationId: "workspace-a", userId: "user-a" },
      expect.any(Function)
    );
    expect(m.fetch).toHaveBeenCalledWith(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/message_a?format=full",
      expect.objectContaining({
        method: "GET",
        headers: { Authorization: "Bearer synthetic-google-credential" },
      })
    );
    expect(tools.sendGmailMessage).toBeUndefined();
  });

  it("a different workspace without credentials cannot read the first workspace", async () => {
    const tools = createWorkspaceConnectorTools({
      ...principal,
      organizationId: "workspace-b",
      userId: "user-b",
    });
    const result = await tools.readGmailMessage.execute?.(
      { messageId: "message_a", organizationId: "workspace-a" },
      options
    );
    expect(result).toHaveProperty("error");
    expect(m.google).toHaveBeenCalledWith(
      "workspace-b",
      expect.any(Function),
      GOOGLE_GMAIL_SCOPE
    );
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it("allows a semantic POST read and keeps the existing read cap", async () => {
    const tools = createWorkspaceConnectorTools(principal);
    m.fetch.mockResolvedValue(
      json({ results: [{ id: "page-a", object: "page" }] })
    );
    const result = await tools.runConnectorRead.execute?.(
      { providerId: "notion", operationId: "search" },
      options
    );
    expect(result).toMatchObject({ ok: true, providerId: "notion" });
    expect(m.fetch).toHaveBeenCalledWith(
      "https://api.notion.com/v1/search",
      expect.objectContaining({ method: "POST" })
    );
    expect(m.recordUsage).toHaveBeenCalledWith(
      "workspace-a",
      "connector_read_notion",
      1
    );
    m.fetch.mockClear();
    m.usage.mockResolvedValue(2000);
    expect(
      await tools.runConnectorRead.execute?.(
        { providerId: "notion", operationId: "search" },
        options
      )
    ).toMatchObject({ code: "usage_limit" });
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it("paid member Agent preserves existing permitted write behavior after approval", async () => {
    const tools = createWorkspaceConnectorTools({
      ...principal,
      workspaceRole: "member",
      isPaid: true,
      agentAccessAuthorized: true,
    });
    m.fetch.mockResolvedValue(json({ id: "synthetic-sent-message" }));
    expect(tools.sendGmailMessage.needsApproval).toBe(true);
    // The SDK invokes execute only after the server-rebuilt approval history.
    const result = await tools.sendGmailMessage.execute?.(
      { to: "qa@example.invalid", subject: "Fixture", body: "Synthetic body" },
      options
    );
    expect(result).toMatchObject({ id: "synthetic-sent-message" });
    expect(m.fetch).toHaveBeenCalledWith(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("the real declarative executor refuses a registered write even through runConnectorRead", async () => {
    const definition = getConnectorSpec("notion");
    assert.ok(definition);
    const spec = vi.mocked(getConnectorSpec).mockReturnValue({
      ...definition,
      operations: [
        { ...definition.operations[0], id: "synthetic_write", kind: "write" },
      ],
    });
    try {
      const tools = createWorkspaceConnectorTools(principal);
      const result = await tools.runConnectorRead.execute?.(
        { providerId: "notion", operationId: "synthetic_write" },
        options
      );
      expect(result).toMatchObject({ ok: false, code: "write_blocked" });
      expect(m.tokens).not.toHaveBeenCalled();
      expect(m.fetch).not.toHaveBeenCalled();
      expect(m.recordUsage).not.toHaveBeenCalled();
    } finally {
      spec.mockReset();
    }
  });

  it("rejects resumed write approvals outside Agent, without blocking read approvals", () => {
    const approved = (name: string) => [
      {
        parts: [
          {
            type: `tool-${name}`,
            state: "approval-responded",
            approval: { approved: true },
          },
        ],
      },
    ];
    for (const name of CONNECTOR_WRITE_TOOLS) {
      expect(hasApprovedConnectorWriteCall(approved(name))).toBe(true);
    }
    for (const name of CONNECTOR_READ_TOOLS) {
      expect(hasApprovedConnectorWriteCall(approved(name))).toBe(false);
    }
    expect(
      hasApprovedConnectorWriteCall([
        {
          parts: [
            { type: "tool-sendGmailMessage", state: "approval-requested" },
          ],
        },
      ])
    ).toBe(false);
  });
});

vi.mock("@/lib/studio/outbound-guard", () => ({
  guardedFetch: (url: string, init?: RequestInit) => fetch(url, init),
}));
