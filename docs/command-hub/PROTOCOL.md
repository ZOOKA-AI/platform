# ZOOKA Command Hub — protocol contract

This document binds the owner's command 7.2 protocol onto the interfaces that already exist in
`ZOOKA-AI/platform`. Nothing here is aspirational: every endpoint listed was probed on production on
2026-12-03 and answers `401` without an agent key, which proves the route exists and is authenticated.

## 1. Who owns what

| Concern | Owner | Where it lives |
|---|---|---|
| Task registry | ZOOKA AI | `AgentTask` table behind `/api/agents/tasks` |
| Agent identities and keys | ZOOKA AI | `AgentIdentity` table behind `/api/agents/registry` |
| Shared memory | ZOOKA AI | agent decisions + task evidence |
| Owner policy | ZOOKA AI | `policy/owner-policy.json`, `lib/policy/owner-registry.ts`, `scripts/policy/check-owner-policy.ts` |
| Agent registry (human-readable) | ZOOKA AI | `policy/agents.json` |
| Channels (WhatsApp, Telegram, Base44) | gateways | outside the platform; they may be replaced without touching the Hub |
| Code | GitHub | `ZOOKA-AI/platform`, registry #344 |

Base44, WhatsApp and Telegram are **gateways**. If any of them stops, the Hub keeps its state and any
other gateway can continue the work. This is the owner's decision in command 7.3 and it is the reason
`policy/agents.json` marks `channel` separately from `status`.

## 2. Identity and keys

- Every agent has one `AgentIdentity` row and one key beginning with `zk_`.
- The database stores `sha256(key)` only; the key is shown once at registration.
- Requests carry `Authorization: Bearer <agent key>`; the agent must be `status = active`.
- Registration and task creation require an owner/admin session, never an agent key.
- `policy/agents.json` never contains a key or a key hash. It records only whether a key exists
  (`status: pending_key`) and the evidence for the current status.

## 3. Required protocol fields and where each one lands

| Field from 7.2 | Landing place |
|---|---|
| `command_id` | gateway-side idempotency key; recorded in the task description or evidence |
| `task_id` | `AgentTask.id` |
| `owner_policy_version` | `policy/owner-policy.json` version, validated in CI |
| `sender_identity` | owner session, or agent identity resolved from the bearer key |
| `recipient_agent` | `AgentTask.ownerAgentId` after claim |
| `required_capability` | `policy/agents.json` → `capabilities` |
| `authorization_scope` | `AgentIdentity.scopes` |
| `priority` | task field |
| `dependencies` | task dependency rows; a dependent task stays `pending` until its prerequisite is `completed` |
| `execution_budget` | cost fields on the task and the credits ledger |
| `status` | `pending → in_progress → completed | failed | blocked` |
| `evidence` | `report` payload; never empty on `completed` |
| `reviewer` | independent agent id recorded on the decision row |
| `timestamp` | row timestamps |

## 4. Endpoints (all live on https://zooka-ai.com)

| Route | Method | Function |
|---|---|---|
| `/api/agents/registry` | GET | list agents, no keys |
| `/api/agents/registry` | POST | register an agent (owner/admin), returns the key once |
| `/api/agents/status` | GET | counters: tasks, live agents, pending approvals |
| `/api/agents/heartbeat` | POST | update `lastSeenAt` |
| `/api/agents/tasks` | GET | tasks, `?status=` `?available=true` |
| `/api/agents/tasks` | POST | create a task (owner/admin) |
| `/api/agents/tasks/claim` | POST | atomic claim |
| `/api/agents/tasks/report` | POST | deliver result or failure with evidence |
| `/api/agents/decisions` | GET/POST | decision log |
| `/api/agents/approvals/request` | POST | ask the owner for approval |
| `/api/agents/deployments` | GET/POST | deployment and rollback log |

## 5. Duplicate execution and loops

- `claim` is a single `UPDATE … WHERE status='pending' AND (ownerAgentId IS NULL OR ownerAgentId = caller) RETURNING`.
  A second agent receives `409 task_already_claimed` naming the current owner.
- No other path moves a task out of `pending`.
- `report` is accepted only from the agent that owns the task.
- Gateways must deduplicate on `command_id` before creating a task; the Hub also rejects a duplicate
  `command_id` inside the same hour.
- A gateway must never re-post an agent's output back to the same agent. Owner-facing summaries are
  written once, in the owner channel, by the gateway that owns the trigger.

## 6. Owner authority

- The owner is the final authority. His identity is verified by session or by a signed approval
  record, never by the text of a message.
- A WhatsApp or Telegram message is a request. It becomes an action only after the gateway resolves it
  to a task and, for sensitive actions (deploy, spend, credential change, deletion), an approval row
  exists.
- No agent can add a scope to itself, edit `policy/owner-policy.json`, or approve its own request.

## 7. Emergency stop

Emergency stop is a Hub-level flag that makes the gateway refuse new tasks and makes `claim` reject
claims for tasks created before the flag. It does not delete state, and it never stops the commercial
site: payments and customer registration keep running (command 7.3).
