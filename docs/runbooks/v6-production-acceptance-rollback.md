# V6 production acceptance / 24-hour rollback

**Release disposition: NO-GO until the owner accepts all evidence and explicitly
approves the production release.** The last approved baseline for this rehearsal
is source revision `4b0b31bc`; keep its ready deployment available. This document
is a deployment runbook, not approval or proof of live execution.

## Acceptance gates

- Record the actual candidate commit and exact isolated test runs. For each
  scheduler pass, retain the persisted run UUID, timestamps, outcome counts and
  synthetic workspace IDs. Distinguish completed work excluded by queue
  selection from empty/held, overlap, capacity and incomplete scans. Do not
  label an incomplete scan as an empty queue.
- Prove same-account workspace switching and distinct principal isolation with
  scoped runtime credentials. Report test-only role checks separately from
  hosted IAM. Never print a real tenant identifier, credential, connection
  string, provider payload or production row count to the public repo.
- Test a held paid action and a held external action without provider
  credentials, outbound effects or debits. Verify approved/rejected/retry paths
  with simulated providers and reconciled idempotent receipts.
- Account for the current general approval-age policy and its 24-hour monitor,
  alongside other approval-token types. Prove alert delivery to the intended
  owner in an authorized isolated channel; a logged alert is not a delivery.
- Privately compare effective ENV names, connection targets/roles, URLs, rate
  quotas, scheduler settings and data schema across the actual deployment
  environments. Do not copy production credentials to QA. Source defaults
  and available parameter names do not establish effective configuration.
- Reconcile application migration history with the live schema and constraints,
  not by replaying everything absent from one ledger. Use
  [migration release stage](migration-release-stage.md) for separate, named,
  owner-approved migrations. Run the exact apply-twice and restore rehearsal
  with disposable data; maintain a backup with validated recovery.
- Record the prior deployment/alias mapping and current scheduler/worker
  controls privately. Rehearse stopping ingress and restoring the prior
  release without destructive schema rollback. A READY rollback candidate
  does not prove a successful rehearsal.

## First 24 hours after an explicitly approved launch

1. **Stop admitting new work.** In an incident, use the authorized operator
   controls to pause new scheduler triggers, external sends and paid actions.
   Confirm that new claims cease. Do not assume one workspace's emergency stop
   pauses platform-wide scheduling. Preserve all existing access controls.
2. **Reconcile in-flight effects.** Capture run/lease/approval/receipt metadata
   in the private incident record. Keep the realtime deadline/settlement
   function available until active paid sessions are verified closed and
   settled. The self-host loop shares its shutdown flag with the realtime
   deadline worker; do not terminate it prematurely. Stop the scheduler
   gracefully when drained. Never automatically replay a possibly completed
   write, external send or paid provider action.
3. **Restore the code baseline if necessary.** Confirm the previously recorded
   deployment is still eligible and that its code works with any separately
   approved schema expansion. With the incident authorization, use the
   hosting rollback control to restore the prior `4b0b31bc` deployment and
   verify every production alias. Do not reset, drop or overwrite the database.
   If compatibility cannot be demonstrated, hold admission and escalate for a
   separately approved forward fix or recovery plan.
4. **Verify before reopening.** Check health, login, two isolated test
   workspaces, no duplicate task/charge/send, reconciled ledger, pending
   approvals, delivery receipt for the owner alert, and workers returning to
   expected health. Record the actual evidence with UTC times. Resume
   gradually only after owner authorization.

Rollback and production acceptance are distinct from disposable CI success.
No costs, migrations, production deployment or production-trigger changes
are authorized by this runbook.
