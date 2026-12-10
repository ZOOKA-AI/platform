# ZOOKA-AI Platform — repository context

This repository is **ZOOKA-AI Platform**, the product at https://zooka-ai.com and
https://platform.zooka-ai.com. It was renamed from `ZOOKA-AI/chatbot` on 2026-11-30; the
repository ID, history, branches and tags were preserved, and GitHub redirects the old path.

## What the product is

An Arabic-first, multi-tenant AI workspace for small service businesses: chat with tools and
memory, autonomous agents with per-run quota, a media/creative studio, real integrations
(GitHub, Vercel, Google Drive, Gmail, Calendar, n8n, Stripe, Supabase), workspace roles and
billing. Read `README.md` first; it separates what is implemented from what is not, and the
`Known gaps` section is authoritative.

Read the [owner execution registry](../docs/registry/README.md) and
[issue #344](https://github.com/ZOOKA-AI/platform/issues/344) before taking an existing assignment.
Use the requirement ID and exact acceptance evidence when updating the checkpoint.

## Stack and layout

- Next.js (App Router) + React + TypeScript, Drizzle ORM on PostgreSQL (Supabase in production).
- `app/` routes and API handlers, `lib/` domain logic and tools, `components/` UI.
- Tests: `tests/unit` (vitest), `tests/e2e` (playwright), `scripts/acceptance` (live probes).
- Migrations in `drizzle/`; never rely on `pnpm db:migrate` for production, use the admin
  migration endpoint documented in `docs/`.

## Rules that must hold in every change

1. **Tenant isolation.** Every query is scoped to the caller's `organizationId`. Never accept an
   organisation id from the request body when the session already carries one.
2. **Quota is atomic.** Usage is reserved in the same transaction as the limit check. Do not add a
   read-then-write quota check.
3. **Fail closed.** Admin and workspace routes without a session return 401/403, never data.
4. **No invented capabilities.** UI copy describes only what the code does. Unbuilt features are
   labelled or removed.
5. **Secrets never enter the repo or the logs.** No keys, tokens, passwords or customer data in
   code, tests, fixtures or reports.
6. **Paid generation stays off** unless a separate commercial decision enables it:
   `PAID_GENERATION_ENABLED=false`, paid video off.
7. **Biome is report-only.** Do not describe lint as clean; `tsc --noEmit` and the test suites are
   the gates.

## Before proposing a change

Run `pnpm exec tsc --noEmit` and the affected suites. A change is done when the type check, the
gate workflow and a live check on the deployed route all pass; a green merge alone is not proof.

## Contact

Official address only: info@zooka-ai.com. Do not add personal addresses or personal handles to
public copy, metadata or documentation.
