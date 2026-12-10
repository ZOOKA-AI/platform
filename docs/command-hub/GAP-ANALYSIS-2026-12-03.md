# Command Hub — gap analysis against owner commands 7.2 and 7.3

Audit date: 2026-12-03. Method: read the live `main` tree, then probe production.

## Already built and verified (no rebuild needed)

1. **Agent registry with per-agent keys.** `AgentIdentity`, key prefix `zk_`, `sha256` stored, key
   shown once, `Authorization: Bearer <key>`, agent must be `active`.
2. **Atomic execution lock.** `POST /api/agents/tasks/claim` is one conditional `UPDATE … RETURNING`;
   a second claimer gets `409 task_already_claimed`.
3. **Task lifecycle with evidence.** `pending → in_progress → completed | failed | blocked`, and
   `report` is accepted only from the owning agent.
4. **Decision log, approvals, deployments.** `/api/agents/decisions`, `/api/agents/approvals/request`,
   `/api/agents/deployments`.
5. **Heartbeat and health.** `/api/agents/heartbeat`, `/api/agents/health`, `/api/agents/status`.
6. **Owner policy enforcement in CI.** `policy/owner-policy.json`, `lib/policy/owner-registry.ts`,
   `scripts/policy/check-owner-policy.ts`, and a gate step (PR #450).
7. **Browser evidence store.** `/api/workspace/browser/sessions/[id]/evidence`.
8. **Live probe 2026-12-03:** all ten agent routes answer `401` on production with and without a body,
   which proves the routes are deployed and auth-gated.

## Missing, and what each one needs

| Gap | Why it is missing | What closes it |
|---|---|---|
| No `AgentIdentity` rows for external agents | Registration needs an owner/admin session; none is usable from this environment | Owner session or a one-time admin registration run |
| Claude, ChatGPT, Manus have no inbound command channel | The vendors expose no API that pushes a task into a running session | Keep them as `manual_session`; coordination stays file/issue based. This is a vendor limit, not a bug |
| WhatsApp and Telegram gateways create no Hub tasks | Both currently talk to Base44, not to `/api/agents/tasks` | Add one gateway step: owner message → `POST /api/agents/tasks` with `command_id` |
| No scheduled heartbeat for agents | Nothing calls `heartbeat` on a schedule | n8n schedule, one call per agent, cheap |
| No failover policy | A task whose owner agent dies stays `in_progress` | Reaper: tasks with no heartbeat past a threshold go back to `pending` with a note |
| No budget controller wired to the Hub | Cost tracking exists in Studio, not per task | Add `execution_budget` and actual cost fields to the task row |
| Emergency stop flag not exposed | No endpoint or table | One flag row plus a check in `claim` and in the gateway |
| Agents are not in the WhatsApp group | Correct by design: agents are not phone numbers | No action. The group stays the owner's channel |

## Honest status of the owner's acceptance tests

| Test | State |
|---|---|
| Receive a verified owner command | NOT_TESTED (needs a gateway wired to the Hub) |
| Assign a real task to a connected agent | NOT_TESTED (no agent identity yet) |
| Authenticated agent acknowledgment | NOT_TESTED |
| Prevent duplicate task execution | VERIFIED in code (conditional UPDATE + 409); live test NOT_TESTED |
| Prevent unauthorized group member commands | VERIFIED in design (group membership is not authorization) |
| Real cross-agent handoff | NOT_TESTED |
| Recover task state from a new session | VERIFIED in code (state is in the database, not in a session) |
| Independent review evidence | NOT_TESTED |
| Return verified results to the owner | NOT_TESTED |
| Reject unsigned or replayed webhook | PARTIAL (Meta webhook signature is verified and proven live; Hub webhooks not implemented) |
| Verify cost accounting | NOT_TESTED for tasks |
| Verify emergency stop | NOT_TESTED (no flag yet) |
| Verify no automated message loops | PARTIAL (command center dedupes by update id; no Hub-level rule yet) |
| Verify secret isolation | VERIFIED (keys are hashed, never returned after registration; registry file holds no secrets) |
