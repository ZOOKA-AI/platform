# General AgentApproval age policy (V6 acceptance)

**Architectural decision:** a general Commander approval is a durable human
decision record, not a temporary bearer token. There is intentionally no
automatically changing expiry field in `AgentApproval`. A request remains
`pending` until the identified authorized workspace owner/admin deliberately
decides it; age alone does not approve, reject, renew, execute, debit credits,
send a message or resume work. A pending decision therefore remains held
across a restart and across the 24-hour boundary. Review the task and current
payload before deciding; abandon a stale task explicitly if its original
intent is no longer valid. A changed payload goes through the existing
payload-bound permission check and may require a fresh request.

This applies to the live `command-center.ts` decision path and scheduler's
latest-approval-state rule. The isolated legacy SQL rehearsal in
`lib/agents/approvals.ts` models a different expiry lifecycle and is not wired
into the live domain or scheduler. Do not call that unscoped rehearsal helper
from runtime code. Command approval tokens, chat confirmations and spend
authorizations retain their own expiry/settlement rules; this policy does not
extend those.

## Legacy monitoring

With `APPROVAL_REMINDER_MODE` unset, empty, or set to `legacy`, the authenticated HTTP scheduler and self-hosted loop use the aggregate sender from `0382181`. It counts effective pending approvals at age >= 24 hours, taking the latest request per workspace and task and counting standalone requests individually. It logs the count when no webhook is configured. With a webhook, the platform login claims the existing 30-minute database window and sends one aggregate event. Unrelated queue work continues when the observation fails. Other owner alerts keep their existing behavior.

Keep tenant enforcement enabled. Use the reviewed reporting contract for the installation, the dedicated reporter login, and the platform login on the same database. Leave the optional policy digest unset for the five-column legacy reader. The ordinary self-hosted contract uses the operator-applied `pending/0093_approval_alert_monitor.sql`. Restricted QA uses the separately reviewed aggregate installer described in [the Preview procedure](../operations/approval-aggregate-preview.md). Keep its existing policies and five database bindings. The new outbox requires this restricted PG17 contract.

## Prepare per-approval delivery

1. On the designated isolated database, verify the backup and the independently approved policy digest. Use the reviewed schema owner with existing permission to assume `zooka_service`. The application and build perform no DDL. Prepare the outbox while legacy delivery is still active.
2. Render the SQL locally and review it. The command prints a complete transaction. Apply that file with the operator's existing private database binding and `psql -X -v ON_ERROR_STOP=1 -f prepare.sql`. Confirm the target privately before applying any file. An older experimental outbox or unexpected catalog fails verification and requires reconciliation of its existing receipt history.
3. Configure the authenticated HTTPS relay and the dedicated database bindings in the deployment's protected settings. The self-hosted Compose and Coolify settings use the same names. Set `APPROVAL_REPORTER_POLICY_SHA256` to the independently reviewed digest. Set `ALERT_WEBHOOK_URL`, `ALERT_WEBHOOK_AUTH_HEADER` and `ALERT_WEBHOOK_AUTH_VALUE` using the verified relay destination and ingress credential. Set `APPROVAL_REMINDER_RELAY_IDEMPOTENT=on` after the relay acceptance rehearsal below. Keep the sender in legacy mode until cutover.

```sh
node scripts/qa/approval-reporter/reminder-outbox-draft.mjs prepare "$APPROVAL_REPORTER_POLICY_SHA256" > prepare.sql
```

## Cutover and rollback

1. Pause every HTTP cron, queue trigger, self-host loop and manual scheduler invocation sharing the database. Drain running old and new revisions and pending HTTP requests. Confirm outstanding relay work and the last downstream effect using the private relay journal. A stopped process or an elapsed lease alone cannot establish that a POST had no effect.
2. Confirm zero effective overdue approvals through the verified reporter. If work remains, continue in the current mode until legitimate owner decisions resolve it. Preserve the approval history. Wait out the final finite legacy delivery window. Reconcile every ambiguous or queued delivery with the relay and downstream owner channel. For a committed key, obtain its matching durable acceptance from the authenticated private relay journal. The verified platform routine accepts the UUID suffix in its acknowledgement array even after the approval is decided. For that exact attested receipt, call the verified platform routine with its UUID in the acknowledgement array and SQL NULL for the retirement argument. Check the returned receipt. For a decided request with an unsettled mapping and definitive non-delivery, run the negative reconciliation below. If the outcome is unknown, keep the existing mode. Preserve any evidence needed for reconciliation before a tenant erasure or database restore.
3. Render and review the corresponding transaction. Apply with the same protected installer binding. Under database locks it checks the source/digest, current mode, zero effective overdue approvals, zero unsettled mappings (including decided requests) and an elapsed legacy window. A failed condition rolls back the entire change. A pre-existing infinite window requires independent reconciliation. Activation adds a named database check that rejects the legacy claim SQL, including SQL from revision `0382181`. Rollback removes only this check. Finite legacy windows and acknowledged mappings are preserved.
4. For activation, set `APPROVAL_REMINDER_MODE=v2` on every sender and the hosted acceptance build, then restart the selected revision. For rollback, complete the rollback transaction first, select `legacy` or restore `0382181`, and restart the legacy senders. Resume triggers only after checking the active revision and mode. On a restored database, reconcile the restored receipt history against the independently durable relay journal before resuming. Restoring to before a receipt was first issued can produce a new key.

```sh
node scripts/qa/approval-reporter/reminder-outbox-draft.mjs activate "$APPROVAL_REPORTER_POLICY_SHA256" --senders-drained-and-relay-reconciled > activate.sql
node scripts/qa/approval-reporter/reminder-outbox-draft.mjs rollback "$APPROVAL_REPORTER_POLICY_SHA256" --senders-drained-and-relay-reconciled > rollback.sql
```

### Reconcile final non-delivery

Keep senders drained and the v2 database fence active. Use the protected platform and reporter bindings for the same target, the reviewed digest, and the original authenticated relay. Supply the single private idempotency key on stdin. Wait until its last send lease expires. The operator command performs an authenticated, read-only HEAD on the delivery URL, with the exact key. It never posts a reminder.

```sh
node --require ./scripts/selfhost/preload.cjs --import tsx scripts/qa/approval-reporter/reconcile-undelivered.ts --senders-drained < "$PRIVATE_RECEIPT_FILE"
```

The relay can return HTTP 200 with `X-Zooka-Final-Non-Delivery` equal to the entire key only after it has durably established zero downstream effects, eliminated any queued or in-flight delivery and permanently disabled delivery for that key. HEAD must only read that journal entry. An absent entry, an unsuccessful lookup, a mismatched key or a positive acceptance header leaves the claim unsettled. Retain the private relay evidence.

After an exact negative attestation, a serializable database transaction verifies the receipt and requires an approved or rejected decision and an expired lease. It records `retired_at` and clears that retry. A repeated confirmed command preserves the first retirement time. Pending approvals, active leases and accepted mappings are ineligible. No approval or decision fields are written. Retry the normal rollback procedure after all claims reconcile.

## Relay and hosted acceptance

The shared ingress must continue to accept existing unkeyed owner-alert events. For v2 approval reminders the relay authenticates ingress, binds the fixed event to the approved platform owner's private QA destination, and deduplicates the opaque `Idempotency-Key` durably across restarts and concurrent requests. It commits the key and downstream delivery obligation together. Downstream forwarding must also reconcile an ambiguous response before resending. After durable acceptance, including a previously committed key, it returns HTTP 2xx with response header `X-Zooka-Durably-Accepted` equal to the full request key. Return a failure while acceptance is uncertain. Keep the journal for the entire retry and restore horizon. Drain and reconcile before moving to a different relay or changing its recipient. Authenticate the server with HTTPS. Plain HTTP is supported only for a local numeric loopback fixture outside hosted deployments.

The sender leases up to eight approvals at a time and processes at most four batches in a pass. Failed HTTP or an absent or mismatched response header leaves the same receipt available after its 30-minute lease, while the approval remains effective. The scheduler reports `incomplete` when its batch budget ends with further work observed. The response and run log carry `failed: true` if any delivery in that capped pass failed verification, or `failed: false` if all attempted deliveries were accepted. Reinvoke the authenticated scheduler promptly until the backlog drains. Monitor failed checks and retries separately. Workspace deletion cascades from the approval to its private mapping.

The named Preview checks the mode against the database. Legacy requires the named v2 fence to be absent and works without the outbox schema. V2 requires the verified fence and outbox. For hosted per-approval acceptance, explicitly select v2. Verify the read-only Preview outbox probe and invoke the authenticated scheduler against synthetic approvals for two workspaces. Exercise concurrent passes, a dropped response after relay commit, relay restart, retry with the same key, and the final downstream effect count. Verify the intended human recipient on the approved private channel and record a redacted receipt independently. The key identifies an alert across attempts. Workspace ownership and approval authority come from the authenticated workspace decision path. Keep request content, identifiers, keys and auth values out of logs, tickets and shared evidence.
