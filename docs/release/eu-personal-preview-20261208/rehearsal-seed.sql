-- LOCAL REHEARSAL ONLY. Run as the disposable cluster's postgres role after
-- 0082 -> 0083 -> 0084 and the EU Preview compatibility layer.
-- These are synthetic records, not copied customer data. All credential-looking
-- strings are inert placeholders; encrypted_tokens below is NOT valid ciphertext.
-- No ON CONFLICT: fixture collisions must fail instead of replacing any row.
-- The parent harness owns the transaction, fresh-cluster guard, and cleanup.
--
-- Users: 800...001=A (org O owner), 800...002=B (same-org member),
--        800...003=C (org P owner).
-- O=11111111-1111-4111-8111-111111111111;
-- P=22222222-2222-4222-8222-222222222222.
-- Record suffixes 1/2/3 consistently mean A/B/C.
-- Families: task 900, schedule 910, session 920, execution 930,
-- approval 940, decision 950, event 960, evidence 970, connection 980.
-- Task/schedule suffix 4 is internal actorless; suffix 5 is external actorless.
-- Session/event/evidence suffix 4 is an ambiguous legacy browser owner.
-- Task/execution suffix 6 is a separate, realistically running expired lease.

INSERT INTO public."User" (id, email, name) VALUES
  ('80000000-0000-4000-8000-000000000001', 'preview-personal-a@example.invalid', 'Synthetic user A'),
  ('80000000-0000-4000-8000-000000000002', 'preview-personal-b@example.invalid', 'Synthetic user B'),
  ('80000000-0000-4000-8000-000000000003', 'preview-personal-c@example.invalid', 'Synthetic user C');

INSERT INTO public."Organization" (id, name, "ownerId") VALUES
  ('11111111-1111-4111-8111-111111111111', 'Synthetic Preview O', '80000000-0000-4000-8000-000000000001'),
  ('22222222-2222-4222-8222-222222222222', 'Synthetic Preview P', '80000000-0000-4000-8000-000000000003');

INSERT INTO public."OrganizationMember" ("organizationId", "userId", role) VALUES
  ('11111111-1111-4111-8111-111111111111', '80000000-0000-4000-8000-000000000001', 'owner'),
  ('11111111-1111-4111-8111-111111111111', '80000000-0000-4000-8000-000000000002', 'member'),
  ('22222222-2222-4222-8222-222222222222', '80000000-0000-4000-8000-000000000003', 'owner');

-- A and B deliberately share an agent and an organization. Their visibility
-- must depend on the authenticated human actor, not agent or tenant separation.
INSERT INTO public."AgentIdentity"
  (id, slug, "displayName", role, "keyHash", environment, "organizationId") VALUES
  ('88000000-0000-4000-8000-000000000001', 'synthetic-preview-o', 'Synthetic Preview O agent', 'worker', repeat('0', 64), 'preview', '11111111-1111-4111-8111-111111111111'),
  ('88000000-0000-4000-8000-000000000002', 'synthetic-preview-p', 'Synthetic Preview P agent', 'worker', repeat('1', 64), 'preview', '22222222-2222-4222-8222-222222222222');

INSERT INTO public."AgentSchedule"
  (id, "organizationId", "agentId", title, instruction, tool,
   "cronExpression", "nextRunAt", "createdBy", "actorUserId") VALUES
  ('91000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '88000000-0000-4000-8000-000000000001', 'Synthetic schedule A', 'Synthetic private schedule instruction A', 'github_repo_inspect', '0 * * * *', now() - interval '1 hour', '80000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001'),
  ('91000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', '88000000-0000-4000-8000-000000000001', 'Synthetic schedule B', 'Synthetic private schedule instruction B', 'github_repo_inspect', '0 * * * *', now() - interval '1 hour', '80000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000002'),
  ('91000000-0000-4000-8000-000000000003', '22222222-2222-4222-8222-222222222222', '88000000-0000-4000-8000-000000000002', 'Synthetic schedule C', 'Synthetic private schedule instruction C', 'github_repo_inspect', '0 * * * *', now() - interval '1 hour', '80000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000003'),
  ('91000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', '88000000-0000-4000-8000-000000000001', 'Synthetic internal actorless schedule', 'Synthetic internal readiness only', 'workspace_readiness_inspect', '0 * * * *', now() - interval '1 hour', 'legacy-internal-label', NULL),
  ('91000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', '88000000-0000-4000-8000-000000000001', 'Synthetic external actorless schedule', 'Synthetic ambiguous legacy schedule', 'github_repo_inspect', '0 * * * *', now() - interval '1 hour', '80000000-0000-4000-8000-000000000001', NULL);

INSERT INTO public."AgentTask"
  (id, "organizationId", title, instruction, "ownerAgentId", environment,
   status, "createdBy", "actorUserId", payload, "scheduleId", "scheduledFor") VALUES
  ('90000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Synthetic task A', 'Synthetic private task instruction A', '88000000-0000-4000-8000-000000000001', 'preview', 'pending', '80000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', '{"tool":"github_repo_inspect"}', '91000000-0000-4000-8000-000000000001', timestamptz '2026-12-08 00:00:00+00'),
  ('90000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'Synthetic task B', 'Synthetic private task instruction B', '88000000-0000-4000-8000-000000000001', 'preview', 'pending', '80000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000002', '{"tool":"github_repo_inspect"}', '91000000-0000-4000-8000-000000000002', timestamptz '2026-12-08 00:00:00+00'),
  ('90000000-0000-4000-8000-000000000003', '22222222-2222-4222-8222-222222222222', 'Synthetic task C', 'Synthetic private task instruction C', '88000000-0000-4000-8000-000000000002', 'preview', 'pending', '80000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000003', '{"tool":"github_repo_inspect"}', '91000000-0000-4000-8000-000000000003', timestamptz '2026-12-08 00:00:00+00'),
  ('90000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'Synthetic internal actorless task', 'Synthetic internal readiness only', '88000000-0000-4000-8000-000000000001', 'preview', 'pending', 'legacy-internal-label', NULL, '{"tool":"workspace_readiness_inspect"}', '91000000-0000-4000-8000-000000000004', timestamptz '2026-12-08 00:00:00+00'),
  ('90000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'Synthetic external actorless task', 'Synthetic ambiguous legacy task', '88000000-0000-4000-8000-000000000001', 'preview', 'pending', '80000000-0000-4000-8000-000000000001', NULL, '{"tool":"github_repo_inspect","actorUserId":"80000000-0000-4000-8000-000000000001"}', '91000000-0000-4000-8000-000000000005', timestamptz '2026-12-08 00:00:00+00'),
  ('90000000-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111', 'Synthetic expired running task A', 'Synthetic expired lease recovery only', '88000000-0000-4000-8000-000000000001', 'preview', 'running', '80000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', '{"tool":"github_repo_inspect"}', NULL, NULL);

INSERT INTO public."AgentExecution"
  (id, "taskId", "organizationId", "agentId", tool, status,
   "startedAt", "finishedAt", "durationMs", "resultSummary", "evidenceRef", "leaseExpiresAt") VALUES
  ('93000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '88000000-0000-4000-8000-000000000001', 'github_repo_inspect', 'succeeded', timestamp '2026-12-08 00:00:00', timestamp '2026-12-08 00:00:01', 1000, 'Synthetic private execution result A', 'synthetic://execution/a', NULL),
  ('93000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', '88000000-0000-4000-8000-000000000001', 'github_repo_inspect', 'succeeded', timestamp '2026-12-08 00:00:00', timestamp '2026-12-08 00:00:01', 1000, 'Synthetic private execution result B', 'synthetic://execution/b', NULL),
  ('93000000-0000-4000-8000-000000000003', '90000000-0000-4000-8000-000000000003', '22222222-2222-4222-8222-222222222222', '88000000-0000-4000-8000-000000000002', 'github_repo_inspect', 'succeeded', timestamp '2026-12-08 00:00:00', timestamp '2026-12-08 00:00:01', 1000, 'Synthetic private execution result C', 'synthetic://execution/c', NULL),
  ('93000000-0000-4000-8000-000000000006', '90000000-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111', '88000000-0000-4000-8000-000000000001', 'github_repo_inspect', 'running', now() - interval '2 minutes', NULL, NULL, NULL, NULL, now() - interval '1 minute');

INSERT INTO public."AgentApproval"
  (id, "taskId", "requestedBy", reason, "organizationId") VALUES
  ('94000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000001', 'Synthetic private approval A', '11111111-1111-4111-8111-111111111111'),
  ('94000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000002', '88000000-0000-4000-8000-000000000001', 'Synthetic private approval B', '11111111-1111-4111-8111-111111111111'),
  ('94000000-0000-4000-8000-000000000003', '90000000-0000-4000-8000-000000000003', '88000000-0000-4000-8000-000000000002', 'Synthetic private approval C', '22222222-2222-4222-8222-222222222222');

INSERT INTO public."AgentDecision"
  (id, "agentId", title, body, "taskId", "organizationId", "approvalId") VALUES
  ('95000000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000001', 'Synthetic decision A', 'Synthetic private decision A', '90000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '94000000-0000-4000-8000-000000000001'),
  ('95000000-0000-4000-8000-000000000002', '88000000-0000-4000-8000-000000000001', 'Synthetic decision B', 'Synthetic private decision B', '90000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', '94000000-0000-4000-8000-000000000002'),
  ('95000000-0000-4000-8000-000000000003', '88000000-0000-4000-8000-000000000002', 'Synthetic decision C', 'Synthetic private decision C', '90000000-0000-4000-8000-000000000003', '22222222-2222-4222-8222-222222222222', '94000000-0000-4000-8000-000000000003');

INSERT INTO public."BrowserSession"
  (id, "organizationId", "taskId", "ownerId", status, "currentUrl", "currentTitle", "expiresAt") VALUES
  ('92000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '90000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'ready', 'https://example.invalid/a', 'Synthetic private browser A', now() + interval '1 hour'),
  ('92000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', '90000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000002', 'ready', 'https://example.invalid/b', 'Synthetic private browser B', now() + interval '1 hour'),
  ('92000000-0000-4000-8000-000000000003', '22222222-2222-4222-8222-222222222222', '90000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000003', 'ready', 'https://example.invalid/c', 'Synthetic private browser C', now() + interval '1 hour'),
  ('92000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', NULL, 'agent:synthetic-legacy-owner', 'stopped', 'https://example.invalid/legacy', 'Synthetic ambiguous legacy browser', now() + interval '1 hour');

INSERT INTO public."BrowserEvent"
  (id, "organizationId", "sessionId", seq, kind, actor, detail) VALUES
  ('96000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '92000000-0000-4000-8000-000000000001', 1, 'navigation', 'human', '{"fixture":"A","note":"synthetic private event A"}'),
  ('96000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', '92000000-0000-4000-8000-000000000002', 1, 'navigation', 'human', '{"fixture":"B","note":"synthetic private event B"}'),
  ('96000000-0000-4000-8000-000000000003', '22222222-2222-4222-8222-222222222222', '92000000-0000-4000-8000-000000000003', 1, 'navigation', 'human', '{"fixture":"C","note":"synthetic private event C"}'),
  ('96000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', '92000000-0000-4000-8000-000000000004', 1, 'navigation', 'agent', '{"fixture":"legacy","note":"synthetic legacy browser event"}');

INSERT INTO public."BrowserEvidence"
  (id, "organizationId", "sessionId", label, url, title, path, bytes) VALUES
  ('97000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '92000000-0000-4000-8000-000000000001', 'Synthetic evidence A', 'https://example.invalid/a', 'Synthetic private screenshot A', 'synthetic/evidence-a.png', 0),
  ('97000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', '92000000-0000-4000-8000-000000000002', 'Synthetic evidence B', 'https://example.invalid/b', 'Synthetic private screenshot B', 'synthetic/evidence-b.png', 0),
  ('97000000-0000-4000-8000-000000000003', '22222222-2222-4222-8222-222222222222', '92000000-0000-4000-8000-000000000003', 'Synthetic evidence C', 'https://example.invalid/c', 'Synthetic private screenshot C', 'synthetic/evidence-c.png', 0),
  ('97000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', '92000000-0000-4000-8000-000000000004', 'Synthetic legacy evidence', 'https://example.invalid/legacy', 'Synthetic ambiguous screenshot', 'synthetic/evidence-legacy.png', 0);

INSERT INTO public.personal_integration_connection
  (organization_id, user_id, provider_id, connection_id, source, encrypted_tokens, scopes) VALUES
  ('11111111-1111-4111-8111-111111111111', '80000000-0000-4000-8000-000000000001', 'github', '98000000-0000-4000-8000-000000000001', 'token', 'synthetic-ciphertext-user-a-not-decryptable', '["synthetic:read"]'),
  ('11111111-1111-4111-8111-111111111111', '80000000-0000-4000-8000-000000000002', 'github', '98000000-0000-4000-8000-000000000002', 'token', 'synthetic-ciphertext-user-b-not-decryptable', '["synthetic:read"]'),
  ('22222222-2222-4222-8222-222222222222', '80000000-0000-4000-8000-000000000003', 'github', '98000000-0000-4000-8000-000000000003', 'token', 'synthetic-ciphertext-user-c-not-decryptable', '["synthetic:read"]');
