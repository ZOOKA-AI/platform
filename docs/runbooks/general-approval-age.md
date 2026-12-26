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

At age **>= 24 hours**, check effective pending approvals using the dedicated
approval reporter connection. When a task has multiple approval requests,
only its latest request (createdAt, then id) counts; standalone requests
are tracked individually. The observation never selects request text or
payload and never alters an approval, task, ledger or decision.

The HTTP scheduler runs the check on each authenticated invocation, and the
self-hosted loop checks on its existing cadence (a five-minute in-process
minimum). An overdue count emits the fixed event
`agent_approvals_pending_24h`, with count and threshold only, on the existing
owner alert channel. When a channel is configured, the scheduler claims one
30-minute delivery window in PostgreSQL before attempting the webhook. The
database clock and unique alert key prevent duplicate attempts across instances
and restarts. A rejected or ambiguous attempt keeps the same window. The next
scheduled pass after that window can retry if overdue approvals remain.
The event is still logged when no webhook is configured. `sent` means the
configured endpoint accepted the HTTP call; delivery to the human owner must
be verified separately. An unavailable or unverified reporting scope emits
a fixed failure code and returns unknown count, never a false healthy zero.
The scheduler proceeds with unrelated work.

The observation requires tenant enforcement and
[`0093_approval_alert_monitor.sql`](../../lib/db/migrations/pending/0093_approval_alert_monitor.sql).
Apply the migration through the separate, approved schema release after reviewing
effective grants on the target. It creates a passwordless `NOLOGIN` reporter.
Provision its dedicated login through the protected database operator workflow,
and bind `DATABASE_URL_APPROVAL_REPORTER` to that login on the same environment's
approved database. Use the same hostname and database name for both connections
on self-hosted installations. The monitor sets its connection and query timeouts
in code. Use the restricted `zooka_platform` login for
`DATABASE_URL_PLATFORM`. It gets access to the delivery window and no report data
through this migration. If the platform role was created later, reapply the ACL
after reviewing the existing role. The optional monitor uses these same explicit
bindings on a self-hosted installation, including Coolify. The normal self-host migration runner
leaves this ACL to the database operator.

An unavailable or unverified binding reports failure. The reporter reads just
the aggregate through a read-only transaction. The scheduler can claim the
window without gaining access to approval rows. A deployment rollback can
leave the additive role and delivery table in place.

## Acceptance

- Test 24-hour boundary immediately before, exactly at and after threshold,
  preserving status and all decision metadata.
- A superseded request and a decided request do not trigger the alert.
- Test scoped runtime role remains unable to observe another workspace, and
  restricted reporting role is read-only. No role widening is part of this
  change.
- Send to an isolated HTTP receiver using a 25-hour synthetic approval. Record
  one receipt for concurrent passes, repeat after restarting the caller, and
  verify that a failed attempt waits for the next window. Verify delivery to the
  owner separately on the approved private QA channel.
- A missing/incorrect reporting role must produce a failed observation while
  the scheduler continues unrelated work. Confirm actual environment bindings,
  restricted credentials and owner alert receipt in an approved isolated
  deployment before production promotion.
