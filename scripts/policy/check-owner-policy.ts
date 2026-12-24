/**
 * Owner Policy Gate. Reads policy/owner-policy.json and fails when the code contradicts a decision.
 *
 * Why it exists: #439 changed the checkout switch and its unit test in the same PR, so the test
 * passed and payment collection opened in production against an explicit owner order. A test that
 * ships with the code it guards can be rewritten with it; this check reads the decision from a
 * separate file instead, and a PR that edits that file is held to its own rules (see below).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseOwnerPolicy } from "../../lib/policy/owner-registry";
import { publicCheckoutEnabled } from "../../lib/saas/commercial-launch";
import { paidGenerationEnabled } from "../../lib/studio/paid-switch";

const POLICY_FILE = "policy/owner-policy.json";
// Values an agent, a typo or a missing variable could produce. None of them may open anything.
// While a decision is closed, even the exact opt-in "true" must not open checkout (two keys).
const NOT_AN_EXPLICIT_YES = [
  undefined,
  "",
  "false",
  "0",
  "no",
  "off",
  "TRUE",
  "True",
  " true",
  "true ",
  "1",
  "yes",
  "on",
  "enabled",
];

const failures: string[] = [];
const parsed = parseOwnerPolicy(JSON.parse(readFileSync(POLICY_FILE, "utf8")));
if (!parsed.success) {
  console.error("Owner policy gate FAILED: invalid owner policy registry.");
  process.exit(1);
}
const registry = parsed.data;
for (const p of registry.policies) {
  if (p.key === "paid_checkout") {
    for (const value of [...NOT_AN_EXPLICIT_YES, "true"]) {
      if (
        publicCheckoutEnabled(value) !==
        (p.value === "open" && value === "true")
      ) {
        failures.push(
          `${p.id}: checkout violates the owner decision for ${JSON.stringify(value)}`
        );
      }
    }
  } else {
    for (const primary of [...NOT_AN_EXPLICIT_YES, "true"]) {
      for (const legacy of NOT_AN_EXPLICIT_YES) {
        const expected =
          p.value === "approved" && (primary === "true" || legacy === "1");
        if (
          paidGenerationEnabled({
            PAID_GENERATION_ENABLED: primary,
            STUDIO_ALLOW_PAID_PROVIDERS: legacy,
          }) !== expected
        ) {
          failures.push(`${p.id}: paid generation violates the owner decision`);
        }
      }
    }
  }
}

// On a pull request: a change to the registry must be a deliberate owner decision, not a side edit.
const base = process.env.POLICY_BASE_SHA;
if (base) {
  // The PR's own files, as GitHub lists them. A diff against the event's base.sha is wrong once
  // main moves: that sha can be older than the main the PR was updated from, so main's own changes
  // (a registry PR merged in between) were charged to every later PR (#455, #456 on 2026-12-03).
  const listed = process.env.POLICY_CHANGED_FILES;
  const changed = (
    listed !== undefined && listed.trim() !== ""
      ? listed
      : execFileSync("git", ["diff", "--name-only", base, "HEAD"], {
          encoding: "utf8",
        })
  )
    .split("\n")
    .map((f) => f.trim())
    .filter(Boolean);
  let existedAtBase = true;
  try {
    execFileSync("git", ["cat-file", "-e", `${base}:${POLICY_FILE}`], {
      stdio: "ignore",
    });
  } catch {
    existedAtBase = false; // the PR that creates the registry is the only exception
  }
  if (existedAtBase && changed.includes(POLICY_FILE)) {
    const others = changed.filter((f) => f !== POLICY_FILE);
    const labels = (process.env.POLICY_PR_LABELS ?? "").split(",");
    if (others.length > 0) {
      failures.push(
        `${POLICY_FILE} must change in a PR of its own; this PR also changes: ${others.join(", ")}`
      );
    }
    if (!labels.includes("owner-decision")) {
      failures.push(`${POLICY_FILE} changed without the owner-decision label`);
    }
  }
}

if (failures.length > 0) {
  console.error("Owner policy gate FAILED:");
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}
console.log(
  `Owner policy gate passed: ${registry.policies.map((p) => `${p.id} ${p.key}=${p.value}`).join("; ")}`
);
