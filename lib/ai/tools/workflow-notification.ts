import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { normalizeN8nBaseUrl } from "@/lib/integrations/n8n/store";

export const workflowId = z
  .string()
  .min(1)
  .max(96)
  .regex(/^[A-Za-z0-9_-]+$/);
export const workflowRoute = z.enum(["platform", "/orphansservice"]);
const origin = z
  .string()
  .max(255)
  .refine((value) => normalizeN8nBaseUrl(value) === value);
const address = z.email().max(254);
const recipientId = z.string().regex(/^[a-z0-9]{26}$/);
const channel = z.enum(["workflow", "email", "notification", "whatsapp"]);
const message = z.string().min(1).max(2048);
const headerText = z
  .string()
  .min(1)
  .max(160)
  .refine((value) => !/[\r\n]/.test(value));
const smtp = z
  .object({
    channel: z.literal("email"),
    recipient: address,
    sender: address,
    credentialId: workflowId,
  })
  .strict();
const notice = z
  .object({
    channel: z.literal("notification"),
    recipient: recipientId,
    credentialId: workflowId,
  })
  .strict();
const whatsapp = z
  .object({
    channel: z.literal("whatsapp"),
    senderNumberId: z.string().regex(/^[1-9][0-9]{4,24}$/),
    recipient: z.string().regex(/^\+[1-9][0-9]{6,14}$/),
    credentialId: workflowId,
  })
  .strict();

export const workflowManifest = z
  .array(
    z
      .object({
        routeScope: workflowRoute,
        workflowId,
        workflowVersion: workflowId,
        origin,
        // This is an already-running instance parked on its immutable workflow snapshot.
        executionId: z.string().regex(/^[1-9][0-9]{0,19}$/),
        waitNodeId: workflowId,
        waitCredentialId: workflowId,
        resumeSignature: z
          .string()
          .min(16)
          .max(2048)
          .regex(/^[A-Za-z0-9._~-]+$/),
        billing: z.enum(["unbilled", "metered"]),
        delivery: z
          .discriminatedUnion("channel", [smtp, notice, whatsapp])
          .optional(),
      })
      .strict()
  )
  .max(32);
export type EnrolledWorkflow = z.infer<typeof workflowManifest>[number];
export type WorkflowRoute = z.infer<typeof workflowRoute>;

// Platform-operator evidence is separate from the workspace-editable enrollment. It covers
// both the dedicated n8n instance and the exact provisioned, non-metered delivery credential.
const costRecords = z
  .array(
    z
      .object({
        organizationId: workflowId,
        routeScope: workflowRoute,
        origin,
        workflowId,
        workflowVersion: workflowId,
        channel,
        credentialId: workflowId.nullable(),
        recipient: z.string().max(254).nullable(),
        audience: z.enum(["none", "one_recipient"]),
        whatsappTestNumberId: z
          .string()
          .regex(/^[1-9][0-9]{4,24}$/)
          .optional(),
        providerMode: z.literal("verified_no_charge_test_number").optional(),
        coverage: z.literal("workflow_and_delivery"),
        evidenceSha256: z.string().regex(/^[0-9a-f]{64}$/),
        validUntil: z.iso.datetime(),
      })
      .strict()
  )
  .max(256);
export function verifiedUnbilled(
  raw: string | null,
  organizationId: string,
  entry: EnrolledWorkflow
) {
  if (!raw || raw.length > 131_072 || entry.billing !== "unbilled") {
    return false;
  }
  const records = costRecords.safeParse(JSON.parse(raw));
  return (
    records.success &&
    records.data.some(
      (grant) =>
        grant.organizationId === organizationId &&
        grant.routeScope === entry.routeScope &&
        grant.origin === entry.origin &&
        grant.workflowId === entry.workflowId &&
        grant.workflowVersion === entry.workflowVersion &&
        grant.channel === (entry.delivery?.channel ?? "workflow") &&
        (entry.delivery?.channel !== "whatsapp" ||
          (grant.providerMode === "verified_no_charge_test_number" &&
            grant.whatsappTestNumberId === entry.delivery.senderNumberId)) &&
        grant.credentialId === (entry.delivery?.credentialId ?? null) &&
        grant.recipient === (entry.delivery?.recipient ?? null) &&
        grant.audience === (entry.delivery ? "one_recipient" : "none") &&
        Date.parse(grant.validUntil) > Date.now()
    )
  );
}
export function approvedPayload(
  entry: EnrolledWorkflow,
  payload: Record<string, unknown>
) {
  const delivery = entry.delivery;
  if (!delivery) {
    return true;
  }
  const expected = {
    channel: z.literal(delivery.channel),
    recipient: z.literal(delivery.recipient),
    message,
  };
  if (delivery.channel === "email") {
    return z
      .object({ ...expected, subject: headerText })
      .strict()
      .safeParse(payload).success;
  }
  const checked = z.object(expected).strict().safeParse(payload);
  // Disallow broad broadcasts even within the approved Mattermost channel.
  return (
    checked.success &&
    (delivery.channel !== "notification" ||
      !/@(?:all|channel|here)\b/i.test(checked.data.message))
  );
}
const node = z.object({
  id: workflowId,
  name: z.string().min(1).max(128),
  type: z.string(),
  typeVersion: z.number(),
  disabled: z.boolean().optional(),
  retryOnFail: z.boolean().optional(),
  parameters: z.record(z.string(), z.unknown()),
  credentials: z.record(z.string(), z.object({ id: workflowId })).optional(),
});
const noOptions = z.object({}).strict();
export function receiverSuffix(route: WorkflowRoute, organizationId: string) {
  const scope = route === "platform" ? "platform" : "orphansservice";
  const tenant = createHash("sha256")
    .update(organizationId)
    .digest("hex")
    .slice(0, 24);
  return `${scope}-${tenant}`;
}

const waitParameters = z
  .object({
    resume: z.literal("webhook"),
    incomingAuthentication: z.literal("headerAuth"),
    httpMethod: z.literal("POST"),
    responseMode: z.literal("onReceived").optional(),
    options: z.object({ webhookSuffix: z.string() }).strict(),
    limitWaitTime: z.literal(false).optional(),
  })
  .strict();
const bodyField = (key: string) => `={{ $json.body.payload.${key} }}`;
function approvedDelivery(
  nodeData: z.infer<typeof node>,
  entry: EnrolledWorkflow
) {
  const target = entry.delivery;
  if (!target) {
    return (
      nodeData.type === "n8n-nodes-base.noOp" &&
      nodeData.typeVersion === 1 &&
      noOptions.safeParse(nodeData.parameters).success
    );
  }
  const p = nodeData.parameters;
  if (target.channel === "whatsapp") {
    return (
      nodeData.type === "n8n-nodes-base.whatsApp" &&
      [1, 1.1, 1.2].includes(nodeData.typeVersion) &&
      nodeData.credentials?.whatsAppApi?.id === target.credentialId &&
      z
        .object({
          resource: z.literal("message").optional(),
          operation: z.literal("send"),
          messagingProduct: z.literal("whatsapp").optional(),
          phoneNumberId: z.literal(target.senderNumberId),
          recipientPhoneNumber: z.literal(bodyField("recipient")),
          messageType: z.literal("text"),
          textBody: z.literal(bodyField("message")),
          additionalFields: noOptions.optional(),
        })
        .strict()
        .safeParse(p).success
    );
  }
  if (target.channel === "email") {
    return (
      nodeData.type === "n8n-nodes-base.emailSend" &&
      [2, 2.1].includes(nodeData.typeVersion) &&
      nodeData.credentials?.smtp?.id === target.credentialId &&
      z
        .object({
          resource: z.literal("email").optional(),
          operation: z.literal("send").optional(),
          fromEmail: z.literal(target.sender),
          toEmail: z.literal(bodyField("recipient")),
          subject: z.literal(bodyField("subject")),
          text: z.literal(bodyField("message")),
          emailFormat: z.literal("text"),
          options:
            nodeData.typeVersion >= 2.1
              ? z.object({ appendAttribution: z.literal(false) }).strict()
              : z
                  .object({ appendAttribution: z.literal(false).optional() })
                  .strict()
                  .optional(),
        })
        .strict()
        .safeParse(p).success
    );
  }
  return (
    nodeData.type === "n8n-nodes-base.mattermost" &&
    nodeData.typeVersion === 1 &&
    nodeData.credentials?.mattermostApi?.id === target.credentialId &&
    z
      .object({
        resource: z.literal("message").optional(),
        operation: z.literal("post").optional(),
        channelId: z.literal(bodyField("recipient")),
        message: z.literal(bodyField("message")),
        attachments: z.array(z.never()).optional(),
        otherOptions: noOptions.optional(),
      })
      .strict()
      .safeParse(p).success
  );
}

const snapshot = z.object({
  id: z.string(),
  workflowId,
  status: z.literal("waiting"),
  finished: z.literal(false),
  data: z.object({ resultData: z.object({ lastNodeExecuted: z.string() }) }),
  workflowData: z.object({
    id: workflowId,
    versionId: workflowId,
    settings: z.object({ errorWorkflow: z.string().optional() }).optional(),
    nodes: z.array(node).length(3),
    connections: z.record(
      z.string(),
      z.record(
        z.string(),
        z.array(
          z.array(
            z.object({
              node: z.string(),
              type: z.literal("main"),
              index: z.literal(0),
            })
          )
        )
      )
    ),
  }),
});
export function pinnedReceiverMatches(
  raw: unknown,
  entry: EnrolledWorkflow,
  organizationId: string
) {
  const result = snapshot.safeParse(raw);
  if (!result.success) {
    return false;
  }
  const run = result.data;
  if (
    run.id !== entry.executionId ||
    run.workflowId !== entry.workflowId ||
    run.workflowData.id !== entry.workflowId ||
    run.workflowData.versionId !== entry.workflowVersion ||
    run.workflowData.settings?.errorWorkflow
  ) {
    return false;
  }
  const nodes = run.workflowData.nodes;
  if (
    nodes.some((n) => n.disabled || n.retryOnFail) ||
    new Set(nodes.map((n) => n.name)).size !== 3 ||
    new Set(nodes.map((n) => n.id)).size !== 3
  ) {
    return false;
  }
  const start = nodes.find(
    (n) => n.type === "n8n-nodes-base.manualTrigger" && n.typeVersion === 1
  );
  const wait = nodes.find(
    (n) =>
      n.id === entry.waitNodeId &&
      n.type === "n8n-nodes-base.wait" &&
      [1, 1.1, 1.2].includes(n.typeVersion)
  );
  const end = nodes.find((n) => approvedDelivery(n, entry));
  if (
    !start ||
    !wait ||
    !end ||
    run.data.resultData.lastNodeExecuted !== wait.name ||
    wait.credentials?.httpHeaderAuth?.id !== entry.waitCredentialId ||
    waitParameters.safeParse(wait.parameters).data?.options.webhookSuffix !==
      receiverSuffix(entry.routeScope, organizationId)
  ) {
    return false;
  }
  const links = run.workflowData.connections;
  const single = (source: string, destination: string) => {
    const connections = links[source];
    const main = connections?.main;
    return (
      !!main &&
      Object.keys(connections).length === 1 &&
      main.length === 1 &&
      main[0].length === 1 &&
      main[0][0].node === destination
    );
  };
  return (
    Object.keys(links).length === 2 &&
    single(start.name, wait.name) &&
    single(wait.name, end.name)
  );
}
