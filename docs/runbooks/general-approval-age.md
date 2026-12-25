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

## Monitoring

At age **>= 24 hours**, check effective pending approvals using the existing
service reporting connection. When a task has multiple approval requests,
only its latest request (createdAt, then id) counts; standalone requests
are tracked individually. The observation never selects request text or
payload and never alters an approval, task, ledger or decision.

The HTTP scheduler runs the check on each authenticated invocation, and the
self-hosted loop checks on its existing cadence (a five-minute in-process
minimum). An overdue count emits the fixed event
`agent_approvals_pending_24h`, with count and threshold only, on the existing
owner alert channel. Each instance throttles duplicate alerts for 30 minutes.
The event is still logged when no webhook is configured. `sent` means the
configured endpoint accepted the HTTP call; delivery to the human owner must
be verified separately. An unavailable or unverified reporting scope emits
a fixed failure code and returns unknown count, never a false healthy zero.
The scheduler proceeds with unrelated work.

The observation requires tenant enforcement and the existing restricted `zooka_service` role and explicit SELECT RLS
policy documented in `docs/release/eu-preview-20261207`. It refuses to declare
a healthy count in the absence of that configuration (and never falls back
to a shared connection), or when that role has
approval-table write privileges. This is not a role grant or migration.

## Acceptance

- Test 24-hour boundary immediately before, exactly at and after threshold,
  preserving status and all decision metadata.
- A superseded request and a decided request do not trigger the alert.
- Test scoped runtime role remains unable to observe another workspace, and
  restricted reporting role is read-only. No role widening is part of this
  change.
- Simulate the alert with an inert local fetch fixture. Verify the exact
  non-sensitive payload and throttling; a local simulated response is not a
  production receipt.
- A missing/incorrect reporting role must produce a failed observation while
  the scheduler continues unrelated work. Confirm actual environment bindings,
  restricted credentials and owner alert receipt in an approved isolated
  deployment before production promotion.
