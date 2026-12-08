# Personal connector task ownership

This change belongs to the complete personal connector stack. It must not be
deployed separately from the personal connection store, provider wrappers and
authenticated connector entrypoints. No production database has been changed by
the implementation or its fixtures.

## Persisted authority

Trusted task and schedule creation capture the full authenticated `actorUserId`.
The `createdBy` display label remains an audit label, never an identity source.
Model inputs, HTTP payloads, agent keys and approval authors cannot replace the
stored actor. Legacy tasks and schedules are not backfilled. Personal account
tasks without a provable full actor need to be recreated after sign-in.

The worker loads only identity metadata through the existing service connection,
scoped to the authenticated agent's organization and assignment. It then enters
short database phases for that stored actor and rechecks current membership and
the tool's existing role requirement. Provider calls happen outside transactions.
The service connection receives no new grants, roles or bypass functions.

Personal tools use the task's declared tool and normalized stored inputs. An
explicit dispatch payload may only replay those exact inputs. Approval requests
bind the task, tool, permissions and payload hash. External account mutations
require approval even when an older agent preference permits unattended updates.
Credential phases recheck membership, task activity and the workspace stop.
Every declared task also requires the dispatcher to request that exact tool,
including a refusal before claim when an internal tool is substituted for a
personal connector task.

## Credentials

Generic worker credentials come only from the personal store, keyed by
organization, full user and provider. Missing, revoked, expired or unreadable
credentials fail closed. There is no platform token or legacy workspace fallback.

Named GitHub probes remain under their existing administrative authorization.
Their current secret value must have `WorkspaceSecret.lastModifiedBy` equal to
the persisted actor. Trusted creation and rotation record that full writer.
Legacy values remain unchanged with a null writer and require an explicit re-save;
neither `createdBy` nor matching timestamps prove the current value's provenance.
When B rotates A's value, A's personal probe can no longer consume that value.
The separate operational administrative secret CRUD behavior is preserved.

## Paid Agent admission and settlement

Background personal connector tasks, including reads, require a freshly resolved
paid entitlement. Synchronous Chat reads are handled separately by the Free Chat
policy. The Chat Commander closure also requires the server-validated Agent mode
flag before queueing any personal connector task, even for a paid workspace.
Model fields or a reservation alone cannot enable that flag. Direct authenticated
Agent task and schedule creation retain admission at dispatch.
Entitlement reconciliation happens before the atomic database admission
phase, so a Stripe lookup cannot hold a task or quota transaction open.

An admitted Chat Agent turn may transfer its server-created `agent_run` UsageEvent
through the trusted tool closure. The stored proof must match the task's exact
organization and user, event kind and quantity. A direct or scheduled task obtains
one atomic reservation at claim time. A retry or lease recovery reuses that proof.
Claim, admission and execution-start commit together; a failed quota reservation
rolls the claim back and never reaches the provider.

Transfer, claim, retry, cancellation and settlement lock in the same order:
the existing workspace `agent_run` usage lock, the proof lock when applicable,
then task rows. This prevents a cancellation/Chat-void/worker race from deadlocking
or spending twice.

Chat `keep` retains its charge. Chat `void` records an explicit release request on
referencing tasks. A shared proof can be released only when all references are
cancelled, failed or blocked and no execution ever started. A committed attempt
remains counted even after provider failure or mid-run cancellation. Safe queued
cancellations reconcile a previously requested void; retries after release reserve
again before doing work.

## Evidence and dispatch privacy

Application queries explicitly filter task, schedule, approval and decision
history by the viewer even when tenant RLS is disabled. Linked execution history
inherits the same filter. Shared agent keys use operational-only claim/report
paths and receive only status and identifiers from trusted worker dispatch.
Human queue triggers limit selection to their own tasks and operational jobs.

Migration 0083 adds restrictive actor policies to tasks and schedules, with a
current-membership check, plus linked-task policies on execution, approval and
decision rows. Same-workspace user B cannot directly read A's personal evidence
as either `zooka_app` or `zooka_runtime`. Actorless access is limited to explicitly
listed internal tools; ambiguous legacy personal tasks remain hidden.

Schedules copy the stored creator to every materialized occurrence. Platform
selection loads queue identity metadata, then returns to each actor for inputs,
materialization and lease recovery. Atomic task claim remains the execution
winner when two dispatchers select the same metadata.

The standalone worker also selects identity metadata only. It parks a permanent
refusal through the actor's database phase and the settlement lock; approval
waits, plan/quota refusals and claim races stay eligible for a later attempt.

## Browser sessions and screenshots

Browser sessions, their events and screenshot files are personal to the full
authenticated `ownerId`. Application predicates bind organization, owner and
current membership even with tenant RLS disabled. A linked task must have that
same persisted actor. Workspace or platform administration does not grant
another person's page contents or controls. The separate workspace emergency
stop remains available without granting content access.

Migration 0084 adds restrictive owner policies to BrowserSession and linked
policies to BrowserEvent/BrowserEvidence. It changes no existing owner values,
adds no service privileges and revokes direct PUBLIC/anon/authenticated grants.
Legacy agent-owned sessions remain stored and are not assigned to a human.
Listing, timeline, frames, stored screenshots, input, recovery and expiration
use owner predicates before runtime or file access. Admin browser tables also
filter by their authenticated viewer; screenshot responses use `no-store`.

Cancelled or revoked worker runs perform no final page read. Their cleanup can
close only the exact browser created by that invocation, even when its database
phase has correctly become unavailable.

## Migration order and rollback

The existing project/browser migrations 0041–0043 and OrganizationMember must
already exist. Apply 0083 before 0084 because browser ownership also validates
the linked task's full actor. The complete personal connector application stack
requires 0082, 0083 and 0084; this is not an independently deployable browser fix.

The 0084 down file deliberately raises `forward_only` before changing anything,
including on an empty database. It never removes owner policies, disables FORCE
RLS or restores public table grants. An application rollback must keep these
database protections and use an actor-aware build. Otherwise personal browser
entrypoints must stay disabled until a forward fix is available. Legacy shared
credential fallbacks must not be restored as a rollback mechanism.

## Local validation

`tests/unit/personal-task-storage.test.ts` runs against PGlite by default and the
same suite runs against a disposable native PostgreSQL database when
`ZOOKA_TEST_WORKER_ACTOR_PG_URL` names a localhost database whose name starts with
`zooka_personal_worker_fixture_`. The fixture refuses any other target. It applies
0083 and 0084 twice and exercises real application/runtime roles, linked evidence RLS,
membership removal, assignment, exact proof validation, claim races, transfer
versus void, cancellation versus admission, and named-secret current-writer
provenance, personal browser reads/writes, revoked browser membership and
owner/admin refusal before browser I/O. Native-only concurrent-connection
checks require the native run. Rollback refusal is exercised both with and
without personal session rows, verifying that policies and revoked grants stay
unchanged.

`tests/unit/personal-worker-actor.test.ts` uses synthetic providers to verify full
actor propagation, colliding audit labels, absent legacy actors, normal member
reads, revocation, approval/resume, paid-plan downgrade, failed admission, stored
payload pinning, cancellation/stops and provider I/O outside database phases.
Existing Commander, worker, schedule, route, template and secret tests also cover
the updated contracts. No real credentials, provider requests, payments, browser
sessions or shared dependency installation are used by these fixtures.
