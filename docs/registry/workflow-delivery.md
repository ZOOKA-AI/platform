# Enrolling scoped workflow delivery

An authorized operator prepares one n8n execution and lets it stop at its Wait node. The chat tool reads that execution's saved workflow snapshot from the management API. After checking the workflow version, node configuration and recipient, it submits the approved payload to that execution's signed resume URL. Editing or republishing the current workflow does not change the saved graph. A successful HTTP receipt records acceptance by n8n. Delivery evidence comes from the execution result and provider receipt. [n8n Wait node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait/) · [n8n resume implementation](https://github.com/n8n-io/n8n/blob/master/packages/cli/src/webhooks/waiting-webhooks.ts)

## Preparing the receiver

1. Configure an approved existing n8n instance with an HTTPS origin, credentials restricted to reading execution details, and a distinct Header Auth credential named `X-Zooka-Workflow-Token`. The header value goes in the workspace vault under `N8N_WEBHOOK_TOKEN`.
2. Use the three-node graph **Manual Trigger → Wait → delivery**. Configure Wait to resume on an authenticated POST with Header Auth and respond immediately. Set Wait’s webhook suffix to `platform-` or `orphansservice-` followed by the first 24 lowercase hexadecimal characters of SHA-256 of the authenticated workspace ID (UTF-8). Disable the time limit and leave all other options empty. This ties the saved receiver to the route and tenant. Each connection has one branch and one destination. Node retries and error workflows must be off.
3. For SMTP use a single Send Email v2 node in plain-text mode. Configure a fixed sender and the expressions `={{ $json.body.payload.recipient }}`, `={{ $json.body.payload.subject }}` and `={{ $json.body.payload.message }}` as To, Subject and Text. Disable “Append n8n Attribution” explicitly on SMTP v2.1 and leave the other options empty. For an approved one-to-one Mattermost notification use Message → Post, with the recipient expression as the channel ID and the message expression as the message. For WhatsApp use Message → Send, a fixed provider test-number ID, a text message, the recipient expression as recipient and the message expression as Text Body. The generic smoke receiver can terminate in a No Operation node. [n8n SMTP](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.sendemail/) · [Mattermost](https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.mattermost/) · [WhatsApp Business Cloud](https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.whatsapp/)
4. Start the approved version using an existing authorized process. Capture its execution ID and the signature from its generated resume URL in the workspace vault. The tool expects the built-in `/webhook-waiting/{executionId}/{scope-and-tenant-suffix}?signature=…` route. An installation without readable snapshot, signed resume URL or compatible Wait configuration cannot dispatch. Enroll a fresh parked execution for each new delivery. Keep signatures, API keys, tokens and recipient data out of the public registry.

The workspace vault entry `N8N_APPROVED_WORKFLOWS` is an array. This synthetic example illustrates an email receiver.

```json
[{
  "routeScope": "platform",
  "workflowId": "workflow-A",
  "workflowVersion": "version-A",
  "origin": "https://workflows.example",
  "executionId": "101",
  "waitNodeId": "wait-node-A",
  "waitCredentialId": "receiver-credential-A",
  "resumeSignature": "REPLACE_WITH_EXECUTION_SIGNATURE",
  "billing": "unbilled",
  "delivery": {
    "channel": "email",
    "credentialId": "smtp-A",
    "recipient": "recipient@example.test",
    "sender": "sender@example.test"
  }
}]
```

## Verifying costs and granting access

A deployment operator separately verifies unmetered workflow execution, transport billing, the provisioned credential, and the single authorized recipient. Record the checksum of the verified evidence and its expiry. The platform reads this independent record from `ZOOKA_N8N_UNMETERED_DELIVERIES`. It must match the enrollment on organization, route, origin, workflow ID/version, channel, credential and recipient. A billable provider requires a settlement integration and verified reservation before use. The current sender admits only verified unbilled deliveries. An operator can verify a no-charge WhatsApp test account only for the exact test number and recipient, with `providerMode` set to `verified_no_charge_test_number` and `whatsappTestNumberId` equal to the enrolled `senderNumberId`. [WhatsApp Business Platform pricing](https://developers.facebook.com/docs/whatsapp/pricing/)

```json
[{
  "organizationId": "workspace-A",
  "routeScope": "platform",
  "origin": "https://workflows.example",
  "workflowId": "workflow-A",
  "workflowVersion": "version-A",
  "channel": "email",
  "credentialId": "smtp-A",
  "recipient": "recipient@example.test",
  "audience": "one_recipient",
  "coverage": "workflow_and_delivery",
  "evidenceSha256": "REPLACE_WITH_VERIFIED_64_HEX_CHARACTER_DIGEST",
  "validUntil": "2027-01-01T00:00:00Z"
}]
```

For the generic No Operation receiver use `workflow` as channel, `null` as credential and recipient, and `none` as audience. A caller sees only the enrollment's workflow ID, version, delivery channel and recipient. The approval card shows the proposed message and recipient before execution. The dispatcher uses two durable claims to bind one approval to one submission and one submission to the parked instance. An ambiguous response requires inspection of the original execution.

## Dedicated Orphans service

The service uses its own database, n8n instance, credentials, enrollment and cost records. Operators provision the dedicated database through `scripts/orphansservice/provision.sql`, add the verified subject's service membership and explicit expiring workflow grant, and enable the service's workflow policy. The runtime can read those controls and record the user's receipts under forced row-level security. Setting `ORPHANS_WORKFLOW_EMERGENCY_STOP=1` or setting the dedicated organization's policy to stopped blocks further dispatch.

Set `ORPHANS_WORKFLOW_ORGANIZATION_ID`, `ORPHANS_N8N_ORIGIN`, `ORPHANS_N8N_API_KEY`, `ORPHANS_N8N_WEBHOOK_TOKEN`, `ORPHANS_N8N_APPROVED_WORKFLOWS` and `ORPHANS_N8N_UNMETERED_DELIVERIES` only in the dedicated service configuration. Use `/orphansservice` as the route in each record. Keep provider credentials in the secret manager and use a distinct service deployment origin and keys. The tool includes the route in its receipt identity, approved payload and provider request.

The optional public referral MCP catalogue uses `ORPHANS_PUBLIC_CATALOGUE_MCP_URL` and `ORPHANS_PUBLIC_CATALOGUE_MCP_TOKEN`. Register a reviewed HTTPS MCP endpoint that implements the read-only `list_public_services` operation with empty arguments. Its output is an array named `services` containing public IDs and a category from education, health, housing, legal or welfare. The adapter returns at most 25 entries. The service registry starts empty when that configuration is absent. Platform Ryze credentials and administrative data are outside the dedicated registry.
