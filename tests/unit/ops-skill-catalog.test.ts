import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "vitest";
import { exportOpsSkills, OPS_SKILLS, skillReadiness } from "@/lib/skills/ops-catalog";

const toolSource = readdirSync("lib/agents/worker-tools").map((f) => readFileSync(`lib/agents/worker-tools/${f}`, "utf8")).join("\n");
const registered = new Set([...toolSource.matchAll(/name: "([a-z_]+)"/g)].map((m) => m[1]));

test("ids are unique, stable kebab-case", () => {
  const ids = OPS_SKILLS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
});

test("every skill carries evidence, verification and rollback", () => {
  for (const s of OPS_SKILLS) {
    assert.ok(s.evidence.length > 0, s.id);
    assert.ok(s.verification.length > 10 && s.rollback.length > 3, s.id);
  }
});

test("state-changing skills require approval", () => {
  for (const s of OPS_SKILLS) {
    const writes = s.modes.some((m) => ["execute", "repair", "rollback", "update", "develop"].includes(m));
    if (writes && (s.risk === "high" || s.risk === "critical")) assert.notEqual(s.approval, "none", s.id);
  }
});

test("the export contains no secret values", () => {
  const out = exportOpsSkills();
  assert.doesNotMatch(out, /postgres(ql)?:\/\/|sk-[A-Za-z0-9]{10}|ghp_[A-Za-z0-9]{10}|eyJ[A-Za-z0-9_-]{20}|-----BEGIN/);
  assert.equal(JSON.parse(out).skills.length, OPS_SKILLS.length);
});

test("readiness is computed from the real tool registry, never declared", () => {
  const audit = OPS_SKILLS.find((s) => s.id === "db-security-audit");
  assert.ok(audit);
  // The read-only audit tool is registered (#370 phase 3): the skill waits for a passing test,
  // it is not declared operational.
  assert.ok(registered.has("db_audit_readonly"));
  assert.deepEqual(skillReadiness(audit, registered), { status: "TESTING", reason: "no_passing_test_recorded" });
  // Applying migrations is not an agent tool: those skills stay NOT_READY and say why.
  const migration = OPS_SKILLS.find((s) => s.id === "migration-execution");
  assert.ok(migration);
  assert.deepEqual(skillReadiness(migration, registered), { status: "NOT_READY", missingTools: ["db_migration_apply"] });
  const deploy = OPS_SKILLS.find((s) => s.id === "production-deploy-verification");
  assert.ok(deploy && registered.has("vercel_deployment_inspect"));
  assert.equal(skillReadiness(deploy, registered).status, "TESTING");
  assert.equal(skillReadiness(deploy, registered, new Date()).status, "OPERATIONAL");
});
