import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import {
  createWorkflowAutomationTools,
  type WorkflowAuthority,
} from "@/lib/ai/tools/workflow-automation";
import { requireTestValue } from "@/tests/helpers/require-test-value";

const mock = vi.hoisted(() => ({
  fetch: vi.fn(),
  secret: vi.fn(),
  creds: vi.fn(),
  membership: vi.fn(),
  stop: vi.fn(),
  claim: vi.fn(),
  phase: vi.fn(),
  receipt: vi.fn(),
  save: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/emergency", () => ({ isEmergencyStopped: mock.stop }));
vi.mock("@/lib/db/queries", () => ({
  getWorkspaceForUser: mock.membership,
  adminDb: () => ({
    select: () => ({
      from: () => ({ where: () => ({ limit: mock.receipt }) }),
    }),
    update: () => ({
      set: (values: unknown) => ({ where: () => mock.save(values) }),
    }),
  }),
}));
vi.mock("@/lib/db/workspace-secrets", () => ({
  getWorkspaceSecretValue: mock.secret,
}));
vi.mock("@/lib/integrations/db-phase", () => ({
  integrationDbPhases: mock.phase,
}));
vi.mock("@/lib/integrations/n8n/store", () => ({
  getN8nCredentials: mock.creds,
  normalizeN8nBaseUrl: (url: string) => new URL(url).origin,
}));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch: mock.fetch }));
vi.mock("@/lib/webhooks/events", () => ({ claimWebhookEvent: mock.claim }));
vi.mock("@/lib/integrations/ryze/api", () => ({
  RYZE_MCP_ENDPOINT: "https://mcp.example/rpc",
  getRyzeMcpAccessToken: vi.fn(),
}));

const ctx = {
  organizationId: "workspace-a",
  userId: "owner-a",
  chatId: "chat-1",
};
const input = {
  workflowId: "a",
  workflowVersion: "release1",
  payload: { message: "test" },
};
const options = { toolCallId: "approved-call", messages: [] };
const origin = "https://workflows.example";
const entry = {
  workflowId: "a",
  workflowVersion: "release1",
  routeScope: "platform",
  origin,
  executionId: "51",
  waitNodeId: "wait",
  waitCredentialId: "auth-1",
  resumeSignature: "fixture-signed-resume-token",
  billing: "unbilled",
};
const cost = {
  organizationId: ctx.organizationId,
  routeScope: "platform",
  origin,
  workflowId: "a",
  workflowVersion: "release1",
  channel: "workflow",
  credentialId: null,
  coverage: "workflow_and_delivery",
  recipient: null,
  audience: "none",
  evidenceSha256: "a".repeat(64),
  validUntil: "2099-01-01T00:00:00Z",
};
const start = {
  id: "start",
  name: "Start",
  type: "n8n-nodes-base.manualTrigger",
  typeVersion: 1,
  parameters: {},
};
const tenantDigest = createHash("sha256")
  .update(ctx.organizationId)
  .digest("hex")
  .slice(0, 24);
const platformSuffix = `platform-${tenantDigest}`;
const wait = {
  id: "wait",
  name: "Approval receiver",
  type: "n8n-nodes-base.wait",
  typeVersion: 1.1,
  credentials: { httpHeaderAuth: { id: "auth-1" } },
  parameters: {
    resume: "webhook",
    httpMethod: "POST",
    incomingAuthentication: "headerAuth",
    responseMode: "onReceived",
    options: { webhookSuffix: platformSuffix },
  },
};
const regular = {
  id: "end",
  name: "Finish",
  type: "n8n-nodes-base.noOp",
  typeVersion: 1,
  parameters: {},
};
const edge = (node: string) => ({ main: [[{ node, type: "main", index: 0 }]] });
const graph = {
  id: "a",
  versionId: "release1",
  nodes: [start, wait, regular],
  connections: { Start: edge(wait.name), [wait.name]: edge("Finish") },
};
const current = {
  id: "51",
  status: "waiting",
  finished: false,
  workflowId: "a",
  data: { resultData: { lastNodeExecuted: wait.name } },
  workflowData: graph,
};
const configure = (
  manifest: object,
  snapshot: object,
  coverage: object | null = cost
) => {
  vi.stubEnv(
    "ZOOKA_N8N_UNMETERED_DELIVERIES",
    coverage ? JSON.stringify([coverage]) : ""
  );
  mock.secret.mockImplementation(async (_org, key) =>
    key === "N8N_WEBHOOK_TOKEN"
      ? "fixture-hook-key"
      : JSON.stringify([manifest])
  );
  mock.fetch.mockImplementation(async (_url, init) =>
    init.method === "POST"
      ? new Response(null, { status: 202 })
      : Response.json(snapshot)
  );
};
beforeEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  mock.phase.mockReturnValue((fn: () => unknown) => fn());
  mock.membership.mockResolvedValue({ id: "workspace-a", role: "owner" });
  mock.stop.mockResolvedValue(false);
  mock.creds.mockResolvedValue({ baseUrl: origin, apiKey: "fixture-api-key" });
  configure(entry, current);
  const keys = new Set<string>();
  let receipt: unknown;
  mock.claim.mockImplementation(async ({ externalId, payload }) => {
    if (keys.has(externalId)) {
      return false;
    }
    keys.add(externalId);
    receipt = payload;
    return true;
  });
  mock.receipt.mockImplementation(async () =>
    receipt ? [{ payload: receipt }] : []
  );
  mock.save.mockImplementation(async (values) => {
    receipt = values.payload;
  });
});

it("binds a human-approved version to its verified webhook and recovers an accepted duplicate", async () => {
  const tools = createWorkflowAutomationTools(ctx);
  const action = tools.trigger_n8n_workflow;
  expect(action.needsApproval).toBe(true);
  const summary = await requireTestValue(
    tools.list_approved_n8n_workflows.execute
  )({}, options);
  expect(summary).toEqual({
    ok: true,
    source: "workspace_registry",
    workflows: [{ workflowId: "a", workflowVersion: "release1" }],
  });
  for (let i = 0; i < 2; i++) {
    expect(await requireTestValue(action.execute)(input, options)).toEqual({
      ok: true,
      workflowId: "a",
      status: "accepted",
      httpStatus: 202,
    });
  }
  const writes = mock.fetch.mock.calls.filter(
    ([, init]) => init.method === "POST"
  );
  expect(writes).toHaveLength(1);
  expect(writes[0][0]).toBe(
    origin +
      "/webhook-waiting/51/" +
      platformSuffix +
      "?signature=" +
      entry.resumeSignature
  );
  expect(mock.fetch.mock.calls[0][0]).toBe(
    `${origin}/api/v1/executions/51?includeData=true`
  );
  expect(JSON.parse(writes[0][1].body)).toEqual({
    routeScope: "platform",
    workflowId: "a",
    workflowVersion: "release1",
    executionId: "51",
    payload: input.payload,
  });
  expect(writes[0][1].headers).toMatchObject({
    "X-Zooka-Workflow-Token": "fixture-hook-key",
  });
  expect(writes[0][1].headers).not.toHaveProperty("X-N8N-API-KEY");
  expect(writes[0][2]).toEqual({ maxHops: 0 });
  expect(JSON.stringify(mock.claim.mock.calls)).not.toContain("message");
});

it("does not repost when a permitted webhook response is lost", async () => {
  mock.fetch.mockImplementation(async (_url, init) => {
    if (init.method === "POST") {
      throw new Error("fixture disconnection");
    }
    return Response.json(current);
  });
  const { trigger_n8n_workflow: action } = createWorkflowAutomationTools(ctx);
  const results = await Promise.all([
    requireTestValue(action.execute)(input, options),
    requireTestValue(action.execute)(input, options),
  ]);
  expect(results).toEqual(
    new Array(2).fill({
      ok: false,
      workflowId: "a",
      status: "not_confirmed",
      error: "verify_execution_before_another_request",
    })
  );
  expect(
    mock.fetch.mock.calls.filter(([, init]) => init.method === "POST")
  ).toHaveLength(1);
});

it.each([
  { id: "99" },
  { workflowId: "another" },
  { status: "success" },
  { finished: true },
  { data: { resultData: { lastNodeExecuted: "different" } } },
  { workflowData: { ...graph, versionId: "wrong" } },
  {
    workflowData: {
      ...graph,
      nodes: [
        start,
        {
          ...wait,
          parameters: {
            ...wait.parameters,
            options: { webhookSuffix: "platform-other-tenant" },
          },
        },
        regular,
      ],
    },
  },
  { workflowData: { ...graph, settings: { errorWorkflow: "another" } } },
  {
    workflowData: {
      ...graph,
      nodes: [start, wait, { ...regular, type: "custom.unknown" }],
    },
  },
  {
    workflowData: {
      ...graph,
      nodes: [start, wait, { ...regular, retryOnFail: true }],
    },
  },
  {
    workflowData: {
      ...graph,
      nodes: [
        start,
        { ...wait, parameters: { ...wait.parameters, limitWaitTime: true } },
        regular,
      ],
    },
  },
  {
    workflowData: {
      ...graph,
      connections: { Start: edge("Finish"), [wait.name]: edge("Finish") },
    },
  },
])("rejects an unverified pinned execution before dispatch", async (change) => {
  configure(entry, { ...current, ...change });
  expect(
    await requireTestValue(
      createWorkflowAutomationTools(ctx).trigger_n8n_workflow.execute
    )(input, options)
  ).toMatchObject({ status: "blocked", error: "pinned_execution_unverified" });
  expect(mock.claim).not.toHaveBeenCalled();
});

it("refuses a foreign workspace, emergency stop, and scope mismatches before networking", async () => {
  const tool = createWorkflowAutomationTools(ctx).trigger_n8n_workflow;
  mock.membership.mockResolvedValueOnce({ id: "workspace-b", role: "owner" });
  await requireTestValue(tool.execute)(input, options);
  mock.stop.mockResolvedValueOnce(true);
  await requireTestValue(tool.execute)(input, options);
  vi.stubEnv("N8N_WORKFLOW_SCOPE", "other");
  await requireTestValue(tool.execute)(input, options);
  expect(mock.fetch).not.toHaveBeenCalled();
  expect(mock.claim).not.toHaveBeenCalled();
  expect(mock.phase).toHaveBeenCalledWith({
    organizationId: ctx.organizationId,
    userId: ctx.userId,
  });
});

it("rejects caller destinations, model confirmation and oversized payloads", async () => {
  const tool = createWorkflowAutomationTools(ctx).trigger_n8n_workflow;
  for (const extra of [
    { approved: true },
    { url: origin },
    { webhookPath: "/other" },
    { payload: { text: "x".repeat(2049) } },
  ]) {
    expect(
      await requireTestValue(tool.execute)({ ...input, ...extra }, options)
    ).toMatchObject({
      status: "blocked",
    });
  }
  expect(mock.fetch).not.toHaveBeenCalled();
});

it("does not advertise the retired path-only workflow action", async () => {
  const { createN8nTools } = await import("@/lib/ai/tools/n8n");
  expect(createN8nTools(ctx.organizationId, ctx.userId)).not.toHaveProperty(
    "runN8nWorkflow"
  );
  expect(mock.creds).not.toHaveBeenCalled();
  expect(mock.fetch).not.toHaveBeenCalled();
});

const mail = {
  channel: "email",
  recipient: "approved@example.test",
  sender: "sender@example.test",
  credentialId: "smtp-1",
};
const room = {
  channel: "notification",
  recipient: "a".repeat(26),
  credentialId: "mattermost-1",
};
const mailNode = {
  ...regular,
  type: "n8n-nodes-base.emailSend",
  typeVersion: 2.1,
  credentials: { smtp: { id: "smtp-1" } },
  parameters: {
    resource: "email",
    operation: "send",
    fromEmail: mail.sender,
    toEmail: "={{ $json.body.payload.recipient }}",
    subject: "={{ $json.body.payload.subject }}",
    text: "={{ $json.body.payload.message }}",
    emailFormat: "text",
    options: { appendAttribution: false },
  },
};
const roomNode = {
  ...regular,
  type: "n8n-nodes-base.mattermost",
  typeVersion: 1,
  credentials: { mattermostApi: { id: "mattermost-1" } },
  parameters: {
    resource: "message",
    operation: "post",
    channelId: "={{ $json.body.payload.recipient }}",
    message: "={{ $json.body.payload.message }}",
    otherOptions: {},
  },
};
const mailPayload = {
  channel: "email",
  recipient: mail.recipient,
  subject: "Approved booking",
  message: "موعدك غدًا",
};
it.each([
  [mail, mailNode, mailPayload],
  [
    room,
    roomNode,
    {
      channel: "notification",
      recipient: room.recipient,
      message: "Single room notice",
    },
  ],
] as const)(
  "submits the exact approved notification to the vetted waiting run",
  async (delivery, node, payload) => {
    configure(
      { ...entry, delivery },
      { ...current, workflowData: { ...graph, nodes: [start, wait, node] } },
      {
        ...cost,
        channel: delivery.channel,
        credentialId: delivery.credentialId,
        recipient: delivery.recipient,
        audience: "one_recipient",
      }
    );
    const result = await requireTestValue(
      createWorkflowAutomationTools(ctx).trigger_n8n_workflow.execute
    )({ ...input, payload }, options);
    expect(result).toMatchObject({ status: "accepted" });
    const writes = mock.fetch.mock.calls.filter(
      ([, init]) => init.method === "POST"
    );
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0][1].body).payload).toEqual(payload);
  }
);
it.each([
  {
    mutation: {
      parameters: {
        ...mailNode.parameters,
        options: { bccEmail: "other@example.test" },
      },
    },
  },
  {
    mutation: {
      parameters: { ...mailNode.parameters, toEmail: "other@example.test" },
    },
  },
  { mutation: { credentials: { smtp: { id: "other" } } } },
  {
    mutation: { parameters: { ...mailNode.parameters, text: "added message" } },
  },
  { mutation: { retryOnFail: true } },
  { mutation: { parameters: { ...mailNode.parameters, options: {} } } },
])(
  "blocks hidden recipients, content, credentials and provider retries",
  async ({ mutation }) => {
    configure(
      { ...entry, delivery: mail },
      {
        ...current,
        workflowData: {
          ...graph,
          nodes: [start, wait, { ...mailNode, ...mutation }],
        },
      },
      {
        ...cost,
        channel: "email",
        credentialId: "smtp-1",
        recipient: mail.recipient,
        audience: "one_recipient",
      }
    );
    expect(
      await requireTestValue(
        createWorkflowAutomationTools(ctx).trigger_n8n_workflow.execute
      )({ ...input, payload: mailPayload }, options)
    ).toMatchObject({ error: "pinned_execution_unverified" });
    expect(mock.claim).not.toHaveBeenCalled();
  }
);
it("requires a provisioned independent cost record and blocks metered WhatsApp even if declared free", async () => {
  for (const evidence of [
    null,
    { ...cost, credentialId: "other" },
    { ...cost, routeScope: "/orphansservice" },
    { ...cost, validUntil: "2020-01-01T00:00:00Z" },
  ]) {
    configure({ ...entry, delivery: mail }, current, evidence);
    expect(
      await requireTestValue(
        createWorkflowAutomationTools(ctx).trigger_n8n_workflow.execute
      )({ ...input, payload: mailPayload }, options)
    ).toMatchObject({ error: "verified_cost_coverage_required" });
  }
  const recipient = "+15550100111";
  configure(
    {
      ...entry,
      delivery: {
        channel: "whatsapp",
        credentialId: "meta",
        senderNumberId: "12345",
        recipient,
      },
    },
    current,
    { ...cost, channel: "whatsapp", credentialId: "meta" }
  );
  expect(
    await requireTestValue(
      createWorkflowAutomationTools(ctx).trigger_n8n_workflow.execute
    )(
      {
        ...input,
        payload: { channel: "whatsapp", recipient, message: "fixture" },
      },
      options
    )
  ).toMatchObject({ error: "verified_cost_coverage_required" });
  expect(mock.fetch).not.toHaveBeenCalled();
});
it("blocks changing a notification recipient or hidden payload fields before provider access", async () => {
  configure({ ...entry, delivery: mail }, current, {
    ...cost,
    channel: "email",
    credentialId: "smtp-1",
  });
  const tool = createWorkflowAutomationTools(ctx).trigger_n8n_workflow;
  for (const payload of [
    { ...mailPayload, recipient: "other@example.test" },
    { ...mailPayload, bcc: "extra" },
    { ...mailPayload, channel: "notification" },
  ]) {
    expect(
      await requireTestValue(tool.execute)({ ...input, payload }, options)
    ).toMatchObject({
      error: "delivery_details_do_not_match",
    });
  }
  configure({ ...entry, delivery: room }, current, {
    ...cost,
    channel: "notification",
    credentialId: room.credentialId,
  });
  expect(
    await requireTestValue(tool.execute)(
      {
        ...input,
        payload: {
          channel: "notification",
          recipient: room.recipient,
          message: "ping @channel",
        },
      },
      options
    )
  ).toMatchObject({ error: "delivery_details_do_not_match" });
  expect(mock.fetch).not.toHaveBeenCalled();
});
it("selects only explicit isolated authority, route manifest, registry and receipts", async () => {
  let tools = createWorkflowAutomationTools({
    ...ctx,
    routeScope: "/orphansservice",
  });
  expect(
    await requireTestValue(tools.trigger_n8n_workflow.execute)(input, options)
  ).toMatchObject({ error: "workspace_access_denied" });
  expect(
    await requireTestValue(tools.mcp_client.execute)(
      { action: "discover" },
      options
    )
  ).toMatchObject({ code: "permission_denied" });
  expect(mock.phase).not.toHaveBeenCalled();
  const claims = new Map<string, unknown>();
  let scope = "platform";
  const authority: WorkflowAuthority = {
    ...ctx,
    routeScope: "/orphansservice",
    mcpServers: new Map(),
    runDb: async (fn) => fn(),
    canUse: async () => true,
    readSecret: async (k) =>
      k === "N8N_WEBHOOK_TOKEN"
        ? "isolated-hook"
        : JSON.stringify([{ ...entry, routeScope: scope }]),
    n8nCredentials: async () => ({ baseUrl: origin, apiKey: "isolated-api" }),
    verifiedCostEvidence: async () =>
      JSON.stringify([{ ...cost, routeScope: "/orphansservice" }]),
    claim: async (key, fingerprint) => {
      if (claims.has(key)) {
        return false;
      }
      claims.set(key, { fingerprint, stage: "claimed" });
      return true;
    },
    receipt: async (key) => claims.get(key),
    accept: async (key, fingerprint, httpStatus) => {
      claims.set(key, { fingerprint, stage: "accepted", httpStatus });
    },
  };
  tools = createWorkflowAutomationTools({
    ...ctx,
    routeScope: "/orphansservice",
    authority,
  });
  expect(
    await requireTestValue(tools.mcp_client.execute)(
      { action: "discover" },
      options
    )
  ).toEqual({ ok: true, source: "registry", servers: [] });
  expect(
    await requireTestValue(tools.trigger_n8n_workflow.execute)(input, options)
  ).toMatchObject({ error: "workflow_not_enrolled" });
  scope = "/orphansservice";
  configure(entry, {
    ...current,
    workflowData: {
      ...graph,
      nodes: [
        start,
        {
          ...wait,
          parameters: {
            ...wait.parameters,
            options: { webhookSuffix: `orphansservice-${tenantDigest}` },
          },
        },
        regular,
      ],
    },
  });
  expect(
    await requireTestValue(tools.trigger_n8n_workflow.execute)(input, options)
  ).toMatchObject({ status: "accepted" });
  expect(
    JSON.parse(requireTestValue(mock.fetch.mock.calls.at(-1))[1].body)
      .routeScope
  ).toBe(scope);
  expect(mock.creds).not.toHaveBeenCalled();
  expect(mock.claim).not.toHaveBeenCalled();
  expect(mock.phase).not.toHaveBeenCalled();
});

it("allows a separately verified no-charge test number only for its one approved WhatsApp recipient", async () => {
  const delivery = {
    channel: "whatsapp",
    credentialId: "meta",
    senderNumberId: "12345",
    recipient: "+15550100111",
  };
  const payload = {
    channel: "whatsapp",
    recipient: delivery.recipient,
    message: "synthetic test",
  };
  const node = {
    ...regular,
    type: "n8n-nodes-base.whatsApp",
    typeVersion: 1.2,
    credentials: { whatsAppApi: { id: "meta" } },
    parameters: {
      resource: "message",
      operation: "send",
      phoneNumberId: "12345",
      recipientPhoneNumber: "={{ $json.body.payload.recipient }}",
      messageType: "text",
      textBody: "={{ $json.body.payload.message }}",
      additionalFields: {},
    },
  };
  const snapshot = {
    ...current,
    workflowData: { ...graph, nodes: [start, wait, node] },
  };
  const grant = {
    ...cost,
    channel: "whatsapp",
    recipient: delivery.recipient,
    audience: "one_recipient",
    credentialId: "meta",
    providerMode: "verified_no_charge_test_number",
    whatsappTestNumberId: "12345",
  };
  const action = createWorkflowAutomationTools(ctx).trigger_n8n_workflow;
  for (const wrong of [
    { whatsappTestNumberId: "98765" },
    { recipient: "+15550100222" },
    { providerMode: undefined },
  ]) {
    configure({ ...entry, delivery }, snapshot, { ...grant, ...wrong });
    expect(
      await requireTestValue(action.execute)({ ...input, payload }, options)
    ).toMatchObject({ error: "verified_cost_coverage_required" });
  }
  expect(mock.fetch).not.toHaveBeenCalled();
  configure({ ...entry, delivery }, snapshot, grant);
  expect(
    await requireTestValue(action.execute)({ ...input, payload }, options)
  ).toMatchObject({
    status: "accepted",
  });
});
