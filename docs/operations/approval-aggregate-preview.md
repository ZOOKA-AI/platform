# Restricted approvals counter in isolated Preview

The V6 QA branch uses a separate aggregate reader. The older five-column contract remains available for its original environments. The pending 0093 file is unchanged and must not be run directly against a database with the two existing restrictive policies.

## Read-only review

1. Independently identify the EU QA project and the migration history. Resolve the provenance of any failed migration before authorizing changes. Review the existing role and table ownership and the complete policies privately. Both restrictive policies must stay in place with their existing USING and WITH CHECK expressions.
2. Print the read-only catalog query with `node scripts/qa/approval-reporter/preview-catalog.mjs`. It does not connect. The query uses a fixed search path for the fingerprint of the policies, role memberships and source grants. Have the authorized QA operator compare the result with the independently reviewed definitions. Never automatically trust a digest obtained from the deployment connection.
3. The service must already be permitted to count all effective approvals under forced RLS, with no superuser or RLS exception. A false or unknown result stops the review. Do not grant it new access or configure its connection string as the reporter.
4. The independent reviewer must check the SQL draft, immutable cooldown fragment, test evidence, target backup and rollback. No hosted migration is part of build, test or this document.

## Standalone draft and runtime

The pure `previewAggregateDraft` function produces a transaction body for review. The isolated test is its only execution path in this repository. It creates a separate schema, a fixed zero-argument SQL count for pending approvals at least 24 hours old, and the platform delivery window. It never grants a reporter access to the approval rows. On a fresh install the reporting role starts with NOLOGIN. Provisioning a dedicated authenticated connection is separate. The installer must own the source table as recorded in the reviewed fingerprint, remain the owner of the new schema, and already be authorized to create the private schema and to assume the service role. During the transaction PostgreSQL requires temporary CREATE permission on that new schema for the transfer. The draft revokes it before commit and the test checks the final state. No additional role membership may be granted to work around a failed check.

Use the reviewed policy fingerprint for `APPROVAL_REPORTER_POLICY_SHA256` on this QA target only. Keep `DATABASE_URL_APPROVAL_REPORTER` in the managed binding service. The prebuild and runtime share one check for the exact approved surface. A mismatch or a missing binding prevents the QA path from being accepted. Confirm the manifest, all five separate role bindings, and two authenticated hosted passes. No secret values belong in the evidence.

## Acceptance and reversal

With legacy delivery selected, the named Preview verifies the restricted reader, existing delivery window and absence of the named v2 fence. The outbox schema is optional in legacy mode. For per-approval hosted acceptance, explicitly select `APPROVAL_REMINDER_MODE=v2` and complete the operator handover. The Preview build additionally verifies the platform login, active legacy-writer fence, outbox, cascading approval foreign key and callable routine through a read-only catalog probe. Follow the [cutover, rollback and relay acceptance procedure](../runbooks/general-approval-age.md#cutover-and-rollback). Keep hosted owner delivery evidence in the private QA channel.
