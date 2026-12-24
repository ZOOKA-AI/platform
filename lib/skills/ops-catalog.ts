/**
 * ZOOKA operational skill catalog: procedures that were executed and verified on
 * this platform (evidence = PR / workflow run), written as structured, portable
 * definitions. No secret values ever appear here, only credential *references*
 * (env/secret names) that the runtime resolves server-side.
 *
 * Readiness is computed, never declared: a skill is OPERATIONAL only when every
 * tool it needs is registered in the ZOOKA agent AND it has a recorded passing
 * test. Otherwise it reports exactly what is missing. This is what the Skills
 * Center must display; a name in a list is not a capability.
 */

export type SkillMode =
  | "read_only"
  | "dry_run"
  | "execute"
  | "develop"
  | "update"
  | "repair"
  | "optimize"
  | "test"
  | "compare"
  | "alternative"
  | "automate"
  | "schedule"
  | "monitor"
  | "rollback";

export type SkillRisk = "low" | "medium" | "high" | "critical";

export interface OpsSkill {
  id: string; // stable, kebab-case, never reused
  version: string;
  nameAr: string;
  nameEn: string;
  category:
    | "database"
    | "security"
    | "github"
    | "deploy"
    | "diagnostics"
    | "coordination"
    | "integrations"
    | "browser";
  description: string;
  /** ZOOKA agent tools (by registered name) the skill calls. */
  requiredTools: string[];
  /** Server-side credential references, never values. */
  credentialRefs: string[];
  modes: SkillMode[];
  risk: SkillRisk;
  /** Modes that change state need an explicit approval in the agent's approval system. */
  approval: "none" | "per_run" | "owner_only";
  steps: string[];
  verification: string;
  rollback: string;
  /** Where this procedure was proven on ZOOKA (PR, workflow run, issue comment). */
  evidence: string[];
  costLimitUsd: number;
  timeoutSec: number;
}

const READ: SkillMode[] = [
  "read_only",
  "dry_run",
  "test",
  "monitor",
  "schedule",
];
const WRITE: SkillMode[] = [...READ, "execute", "repair", "rollback"];

export const OPS_SKILLS: OpsSkill[] = [
  {
    id: "db-security-audit",
    version: "1.0.0",
    nameAr: "تدقيق أمن قاعدة البيانات",
    nameEn: "Database Security Audit",
    category: "database",
    description:
      "Read-only audit of RLS, policies, grants to anon/authenticated, BYPASSRLS roles, SECURITY DEFINER functions, default ACLs, FK validation and invalid indexes. Names and counts only, never row data.",
    requiredTools: ["db_audit_readonly"],
    credentialRefs: ["secret:PRODUCTION_DATABASE_URL (GitHub Actions)"],
    modes: READ,
    risk: "medium",
    approval: "none",
    steps: [
      "Connect with TLS through the read-only diagnose workflow",
      "Run catalog queries (pg_class, pg_policy, role_table_grants, pg_default_acl, pg_proc.prosecdef)",
      "Emit AUDIT lines as JSON",
      "Classify findings by severity",
    ],
    verification:
      "Every AUDIT line is present; an ERROR line is reported as a failure, not as an empty result.",
    rollback: "Not applicable (read-only).",
    evidence: [
      "workflow run 46357044195",
      "https://github.com/ZOOKA-AI/platform/issues/344#issuecomment-7269422645",
    ],
    costLimitUsd: 0,
    timeoutSec: 600,
  },
  {
    id: "db-permission-repair",
    version: "1.0.0",
    nameAr: "إصلاح صلاحيات قاعدة البيانات",
    nameEn: "Database Permission Repair",
    category: "database",
    description:
      "Revoke stray grants, enable RLS, enforce least privilege and fix default privileges with an idempotent, reversible migration.",
    requiredTools: ["db_audit_readonly", "db_migration_apply"],
    credentialRefs: ["secret:PRODUCTION_DATABASE_URL (GitHub Actions)"],
    modes: WRITE,
    risk: "high",
    approval: "owner_only",
    steps: [
      "Audit first (db-security-audit)",
      "Write pending migration guarded by role/table existence checks",
      "Prove on a disposable PostgreSQL: apply twice, assert app role still reads its tenant and denied roles are denied",
      "PR → gate + CodeQL",
      "Apply via migration workflow (confirm=APPLY)",
      "Re-audit production",
    ],
    verification:
      "Re-audit shows the finding gone (e.g. anon_grant_tables=[]) and runtime errors unchanged.",
    rollback:
      "Inverse GRANT / ALTER ROLE statements recorded in the migration header.",
    evidence: ["PR #363", "PR #366", "workflow runs 46359410094, 46360973405"],
    costLimitUsd: 0,
    timeoutSec: 900,
  },
  {
    id: "anonymous-access-detection",
    version: "1.0.0",
    nameAr: "كشف الوصول المجهول",
    nameEn: "Anonymous Access Detection",
    category: "security",
    description:
      "Detect tables, sequences and functions reachable by Supabase REST roles (anon/authenticated), including runtime-created tables that inherit default privileges.",
    requiredTools: ["db_audit_readonly"],
    credentialRefs: ["secret:PRODUCTION_DATABASE_URL (GitHub Actions)"],
    modes: READ,
    risk: "medium",
    approval: "none",
    steps: [
      "List role_table_grants for anon/authenticated",
      "List SECURITY DEFINER functions executable by anon",
      "Cross-check against RLS state",
    ],
    verification: "Empty lists on a hardened database.",
    rollback: "Not applicable.",
    evidence: ["PR #363 (WebhookRateBucket)", "PR #366 (membership helpers)"],
    costLimitUsd: 0,
    timeoutSec: 600,
  },
  {
    id: "migration-execution",
    version: "1.0.0",
    nameAr: "تنفيذ ترحيلات قاعدة البيانات",
    nameEn: "Database Migration Execution",
    category: "database",
    description:
      "Apply exactly the named, reviewed migration files to production through the gated workflow, after a disposable-database test.",
    requiredTools: ["db_migration_apply"],
    credentialRefs: ["secret:PRODUCTION_DATABASE_URL (GitHub Actions)"],
    modes: ["dry_run", "test", "execute", "rollback"],
    risk: "critical",
    approval: "owner_only",
    steps: [
      "Plan mode lists missing tables",
      "Test on disposable PostgreSQL (idempotent apply ×2)",
      "Merge PR after gate",
      "Dispatch apply with files=… confirm=APPLY",
      "Re-audit",
    ],
    verification: "Workflow success and post-apply audit.",
    rollback:
      "Recorded inverse migration; restore test proves backups restore.",
    evidence: ["workflow runs 46359410094, 46360973405"],
    costLimitUsd: 0,
    timeoutSec: 900,
  },
  {
    id: "ssrf-guard-verification",
    version: "1.0.0",
    nameAr: "التحقق من حماية SSRF",
    nameEn: "Outbound Request (SSRF) Verification",
    category: "security",
    description:
      "Prove every outbound fetch is assessed and pinned to the vetted address: IPv4/IPv6 literals, IPv4-mapped IPv6, NAT64, loopback, metadata, redirects, DNS rebinding.",
    requiredTools: ["github_repo_inspect"],
    credentialRefs: [],
    modes: READ,
    risk: "low",
    approval: "none",
    steps: [
      "Probe assessOutbound with encoded/IPv6 forms",
      "Run outbound-guard regression suite incl. real local-server pinning proof",
      "List guardedFetch callers and bare fetch calls",
    ],
    verification: "All probes refused; pinning test passes.",
    rollback: "Not applicable.",
    evidence: [
      "PR #352 commits 8a4a56c, 096b485",
      "https://github.com/ZOOKA-AI/platform/pull/352#issuecomment-7268824476",
    ],
    costLimitUsd: 0,
    timeoutSec: 600,
  },
  {
    id: "codeql-diagnostics",
    version: "1.0.0",
    nameAr: "تشخيص تنبيهات CodeQL",
    nameEn: "CodeQL Diagnostics",
    category: "github",
    description:
      "Read CodeQL check-run annotations, map each alert to code, and decide fix vs documented false positive. Never hide an alert by switching to an unmodelled sink.",
    requiredTools: ["github_repo_inspect"],
    credentialRefs: ["connector:github"],
    modes: READ,
    risk: "low",
    approval: "none",
    steps: [
      "Read check-run output + annotations",
      "Reproduce with a probe/test",
      "Fix root cause or write evidence for dismissal by the owner",
    ],
    verification: "CodeQL check green, or owner dismissal linked to evidence.",
    rollback: "Not applicable.",
    evidence: ["PR #352"],
    costLimitUsd: 0,
    timeoutSec: 300,
  },
  {
    id: "pr-ci-verification",
    version: "1.0.0",
    nameAr: "التحقق من CI وطلبات السحب",
    nameEn: "Pull Request & CI Verification",
    category: "github",
    description:
      "Check gate, CodeQL and Vercel status on the PR head, read failing-test logs, fix, push, and merge only when every required check passes.",
    requiredTools: ["github_repo_inspect"],
    credentialRefs: ["connector:github"],
    modes: [...READ, "execute", "repair"],
    risk: "medium",
    approval: "per_run",
    steps: [
      "Read check-runs for head SHA",
      "On failure read --log-failed and locate the test",
      "Fix and push to the same branch (no force push)",
      "Merge when gate+CodeQL+Vercel are green",
    ],
    verification:
      "Merge commit exists and production deployment READY on that SHA.",
    rollback: "Revert PR.",
    evidence: ["PR #352 gate failure → 096b485", "PR #363", "PR #366"],
    costLimitUsd: 0,
    timeoutSec: 1800,
  },
  {
    id: "production-deploy-verification",
    version: "1.0.0",
    nameAr: "التحقق من نشر الإنتاج",
    nameEn: "Production Deployment Verification",
    category: "deploy",
    description:
      "Confirm the production deployment is READY on the merged SHA, all three domains load, and runtime errors did not increase.",
    requiredTools: ["vercel_deployment_inspect"],
    credentialRefs: ["connector:vercel"],
    modes: [...READ, "rollback"],
    risk: "medium",
    approval: "per_run",
    steps: [
      "List production deployments, match githubCommitSha",
      "Load zooka-ai.com, www, platform",
      "Compare runtime error clusters before/after",
    ],
    verification: "READY + 3 domains OK + no new error cluster.",
    rollback: "Promote previous READY deployment.",
    evidence: ["dpl_BkVLpjJWa3QTegtYS8SnHFMbqKP4 (bf8a42e)"],
    costLimitUsd: 0,
    timeoutSec: 600,
  },
  {
    id: "runtime-diagnostics",
    version: "1.0.0",
    nameAr: "تشخيص أخطاء التشغيل",
    nameEn: "Runtime Diagnostics",
    category: "diagnostics",
    description:
      "Read aggregated runtime errors and logs, separate pre-existing clusters (first-seen date) from regressions.",
    requiredTools: ["vercel_deployment_inspect"],
    credentialRefs: ["connector:vercel"],
    modes: READ,
    risk: "low",
    approval: "none",
    steps: [
      "Fetch error clusters for a window",
      "Compare first-seen with deployment time",
      "Classify regression vs pre-existing",
    ],
    verification:
      "Each cluster labelled with first-seen and owning deployment.",
    rollback: "Not applicable.",
    evidence: [
      "https://github.com/ZOOKA-AI/platform/issues/344#issuecomment-7269935345",
    ],
    costLimitUsd: 0,
    timeoutSec: 300,
  },
  {
    id: "repository-architecture-audit",
    version: "1.0.0",
    nameAr: "تدقيق بنية المستودع",
    nameEn: "Repository Architecture Audit",
    category: "github",
    description:
      "Automated-first audit: inventory, typecheck, lint correctness/security rules, dependency audit, then manual review of flagged files only.",
    requiredTools: ["github_repo_inspect"],
    credentialRefs: ["connector:github"],
    modes: READ,
    risk: "low",
    approval: "none",
    steps: [
      "Inventory files/routes/pages/migrations/tests",
      "tsc + biome (correctness/security) + pnpm audit",
      "Review only flagged locations",
      "File fixes as PRs, the rest as assigned issues",
    ],
    verification: "Findings list with file:line and an owner per finding.",
    rollback: "Not applicable.",
    evidence: [
      "https://github.com/ZOOKA-AI/platform/issues/344#issuecomment-7269422645",
    ],
    costLimitUsd: 0,
    timeoutSec: 1200,
  },
  {
    id: "dependency-security-repair",
    version: "1.0.0",
    nameAr: "إصلاح ثغرات المكتبات",
    nameEn: "Dependency Security Repair",
    category: "security",
    description:
      "Resolve advisories with compatible updates only; document build-only or cross-major cases instead of forcing them.",
    requiredTools: ["github_repo_inspect"],
    credentialRefs: ["connector:github"],
    modes: [...READ, "repair"],
    risk: "medium",
    approval: "per_run",
    steps: [
      "pnpm audit --prod --json",
      "Classify runtime vs build-only",
      "Update within major or override same-major",
      "Full tests + build",
    ],
    verification: "Audit before/after attached to PR; tests green.",
    rollback: "Revert lockfile.",
    evidence: ["issue #367 → PR #368"],
    costLimitUsd: 0,
    timeoutSec: 1800,
  },
  {
    id: "multi-agent-coordination",
    version: "1.0.0",
    nameAr: "تنسيق الوكلاء",
    nameEn: "Multi-Agent Coordination",
    category: "coordination",
    description:
      "One owner per task, recorded in #344; assignments through real channels (issue assignment to Copilot, @copilot PR comments); unacknowledged tasks stay AWAITING_AGENT_ACKNOWLEDGEMENT.",
    requiredTools: ["github_repo_inspect"],
    credentialRefs: ["connector:github"],
    modes: [...READ, "execute"],
    risk: "low",
    approval: "none",
    steps: [
      "Create issue with acceptance criteria",
      "Assign copilot-swe-agent[bot]",
      "Verify a linked PR appears (acknowledgement)",
      "Review PR before accepting",
    ],
    verification: "Linked PR exists; work accepted only after review + gate.",
    rollback: "Close PR / unassign.",
    evidence: ["#361→#362", "#364→#365", "#367→#368"],
    costLimitUsd: 0,
    timeoutSec: 300,
  },
  {
    id: "integration-health-check",
    version: "1.0.0",
    nameAr: "فحص صحة التكاملات",
    nameEn: "Integration Health Check",
    category: "integrations",
    description:
      "Report each connector's real state from a live probe, never from the presence of a stored credential.",
    requiredTools: ["connector_status", "connector_read"],
    credentialRefs: ["vault:workspace-secrets"],
    modes: READ,
    risk: "low",
    approval: "none",
    steps: [
      "List connectors",
      "Probe each with a read call",
      "Report connected/degraded/not configured",
    ],
    verification: "Every 'connected' entry has a successful probe timestamp.",
    rollback: "Not applicable.",
    evidence: ["lib/agents/worker-tools/connectors.ts"],
    costLimitUsd: 0,
    timeoutSec: 300,
  },
  {
    id: "browser-multistep-task",
    version: "1.0.0",
    nameAr: "مهمة متصفح متعددة الخطوات",
    nameEn: "Multi-Step Browser Task",
    category: "browser",
    description:
      "Navigate, read, click and fill forms on authorised sites through the platform's browser runtime. Never copies cookies or passwords; stops at MFA/CAPTCHA.",
    requiredTools: ["browser_task_run"],
    credentialRefs: ["secret:BROWSERLESS_TOKEN"],
    modes: [...READ, "execute"],
    risk: "high",
    approval: "per_run",
    steps: [
      "Plan steps",
      "Run through browser_task_run in an isolated session",
      "Capture result + screenshot",
      "Stop and ask at login/MFA",
    ],
    verification: "Result extracted and screenshot attached to the run.",
    rollback: "Depends on site; irreversible submits require approval.",
    evidence: ["tests/unit/browser-runtime-live.test.ts"],
    costLimitUsd: 0.05,
    timeoutSec: 300,
  },
  {
    id: "pre-migration-backup",
    version: "1.0.0",
    nameAr: "نسخة احتياطية قبل الترحيل",
    nameEn: "Pre-Migration Backup",
    category: "database",
    description:
      "Before any production migration: record the provider backup / PITR point, take a read-only export with row counts, SHA-256 and timestamp, prove restore in an isolated database, then migrate and verify.",
    requiredTools: ["db_audit_readonly"],
    credentialRefs: ["secret:PRODUCTION_DATABASE_URL (GitHub Actions)"],
    modes: [...READ, "execute"],
    risk: "high",
    approval: "owner_only",
    steps: [
      "Read backup plan / latest backup or PITR point",
      "Read-only export: per-table row counts + SHA-256 + UTC time",
      "Restore into a disposable PostgreSQL and compare counts",
      "Only then run the migration skill",
      "Re-verify counts after",
    ],
    verification:
      "Restore test counts equal production counts; checksum recorded in #344.",
    rollback: "Restore from the recorded export or provider PITR point.",
    evidence: [
      "Perplexity Computer task 61a59343 (procedure)",
      "scripts/release/restore-test.sh (RESTORE VERIFIED)",
    ],
    costLimitUsd: 0,
    timeoutSec: 1800,
  },
  {
    id: "agent-live-acceptance",
    version: "1.0.0",
    nameAr: "اختبار قبول الوكيل الحي",
    nameEn: "Agent Live Acceptance Test",
    category: "diagnostics",
    description:
      "Ten live checks on a test account: a real tool returns a Tool Call ID; approval is requested before any create; the model shown is the model that answered; coding routes to a stronger model; provider failover is logged; no PASS is reported without a tool result.",
    requiredTools: ["workspace_readiness_inspect", "vercel_deployment_inspect"],
    credentialRefs: ["owner-provided QA account (never the owner account)"],
    modes: ["read_only", "test", "monitor", "schedule"],
    risk: "medium",
    approval: "per_run",
    steps: [
      "Sign in as the QA account",
      "Run the 10 scenarios",
      "Capture Tool Call IDs and execution log entries",
      "Mark each PASS only with tool evidence",
    ],
    verification: "10/10 with evidence links; any FAIL opens an issue.",
    rollback:
      "Cancel any queued task the test created from the command center.",
    evidence: [
      "Perplexity Computer task 355a69d6: PRs #294 #296 #299 #300 #302",
    ],
    costLimitUsd: 0.2,
    timeoutSec: 900,
  },
  {
    id: "connector-probe-matrix",
    version: "1.0.0",
    nameAr: "مصفوفة فحص الموصلات",
    nameEn: "Connector Probe Matrix",
    category: "integrations",
    description:
      "Exercise every token connector against unlinked / 401 / 403 / provider-down / network-down and require a clear status (expired, re-link) instead of a crash.",
    requiredTools: ["connector_status"],
    credentialRefs: ["vault:workspace-secrets"],
    modes: READ,
    risk: "low",
    approval: "none",
    steps: [
      "Enumerate connectors",
      "Simulate each failure state in tests",
      "Probe live where a test credential exists",
      "Report per connector",
    ],
    verification:
      "Every connector returns a typed status for every state; no unhandled exception.",
    rollback: "Not applicable.",
    evidence: ["Perplexity Computer task 355a69d6 (12 connectors fixed)"],
    costLimitUsd: 0,
    timeoutSec: 600,
  },
  {
    id: "n8n-workflow-repair",
    version: "1.0.0",
    nameAr: "إصلاح سير عمل n8n",
    nameEn: "n8n Workflow Repair",
    category: "integrations",
    description:
      "Failed execution → failing node → root cause; test candidate credentials read-only; rebind credential (never inline tokens in node code); fix invalid wiring; back up the previous version; prove with a live execution. Only for workflows owned by the requesting project (ZOOKA ≠ Royal Haroon).",
    requiredTools: ["connector_read", "connector_link"],
    credentialRefs: ["n8n credential ids (references only)"],
    modes: WRITE,
    risk: "high",
    approval: "per_run",
    steps: [
      "Read the failed execution and node",
      "Classify: expired credential / inline secret / invalid wiring",
      "Back up workflow JSON",
      "Rebind native credential; remove inline secrets",
      "Run once and check every node output",
    ],
    verification: "A new execution succeeds and each node returns data.",
    rollback: "Re-import the backed-up workflow JSON.",
    evidence: ["Solas (Base44) session 2026-11-30: executions 73866, 73869"],
    costLimitUsd: 0,
    timeoutSec: 900,
  },
  {
    id: "agent-failover",
    version: "1.0.0",
    nameAr: "تحويل المهمة عند تعطل وكيل",
    nameEn: "Agent Failover",
    category: "coordination",
    description:
      "Detect a failed or empty agent session from its run logs, classify the cause from evidence (safety refusal, no output, quota), stop the conflicting assignment, reassign to an available agent on the same branch, and resume from the #344 checkpoint.",
    requiredTools: ["github_repo_inspect"],
    credentialRefs: ["connector:github"],
    modes: [...READ, "execute"],
    risk: "medium",
    approval: "none",
    steps: [
      "Read the agent's Actions run log",
      "Classify from the error text, not by assumption",
      "Comment and stop the stalled assignment",
      "Reassign; continue on the existing branch (no duplicate branch)",
      "Record the checkpoint",
    ],
    verification:
      "The task has exactly one active owner and new commits within the next session.",
    rollback: "Return the task to the original agent.",
    evidence: [
      "Copilot #362 run 46365372013 (safety refusal) → independent review → #372",
    ],
    costLimitUsd: 0,
    timeoutSec: 300,
  },
  {
    id: "platform-audit",
    version: "1.0.0",
    nameAr: "فحص المنصة",
    nameEn: "Platform Audit",
    category: "diagnostics",
    description:
      "Reads this workspace's own agents, tasks and executions, the latest deployment, the repository and connector status, and reports each part with its own evidence. Read-only. Runs through skill_run only for an agent assigned every tool it lists.",
    requiredTools: [
      "workspace_readiness_inspect",
      "vercel_deployment_inspect",
      "github_repo_inspect",
      "connector_status",
    ],
    credentialRefs: ["workspace connectors (vault references)"],
    modes: ["read_only", "test", "monitor", "schedule"],
    risk: "low",
    approval: "none",
    steps: [
      "Workspace readiness (agents, projects, tasks, schedules, executions)",
      "Latest Vercel deployment state",
      "Repository health",
      "Connector status",
      "One report; a failed part is reported as failed",
    ],
    verification:
      "Every part returns ok with evidence, or its error is shown; never a summary without tool results.",
    rollback: "Not applicable (read-only).",
    evidence: ["skill_run worker tool"],
    costLimitUsd: 0,
    timeoutSec: 110,
  },
];

export type SkillReadiness =
  | { status: "OPERATIONAL" }
  | { status: "NOT_READY"; missingTools: string[] }
  | { status: "TESTING"; reason: "no_passing_test_recorded" };

/** Readiness from facts: registered tools and a recorded passing test. */
export function skillReadiness(
  skill: OpsSkill,
  registeredTools: ReadonlySet<string>,
  lastPassedAt?: Date | null
): SkillReadiness {
  const missingTools = skill.requiredTools.filter(
    (tool) => !registeredTools.has(tool)
  );
  if (missingTools.length > 0) {
    return { status: "NOT_READY", missingTools };
  }
  if (!lastPassedAt) {
    return { status: "TESTING", reason: "no_passing_test_recorded" };
  }
  return { status: "OPERATIONAL" };
}

/** Portable export: the catalog as JSON, which by construction contains no secret values. */
export function exportOpsSkills(): string {
  return JSON.stringify(
    { format: "zooka-ops-skills", version: 1, skills: OPS_SKILLS },
    null,
    2
  );
}
