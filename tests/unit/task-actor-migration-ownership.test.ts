import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const directory = "lib/db/migrations/pending";
const name = "0083_task_actor_identity";
const sql = (suffix: string) =>
  readFileSync(join(directory, name + suffix), "utf8");

it("owns the complete 0083 expansion once, with personal isolation", () => {
  expect(
    readdirSync(directory)
      .filter((file) => /^0083_.*\.sql$/.test(file))
      .sort()
  ).toEqual([`${name}.down.sql`, `${name}.sql`]);
  const forward = sql(".sql");
  expect(forward.match(/ADD COLUMN IF NOT EXISTS/g)).toHaveLength(5);
  expect(
    forward.match(
      /CREATE INDEX IF NOT EXISTS "AgentTask_agentUsageReservationId_idx"/g
    )
  ).toHaveLength(1);
  expect(forward).toContain(
    '"agentUsageReleaseRequested" boolean NOT NULL DEFAULT false'
  );
  expect(forward).toContain('"lastModifiedBy" uuid');
  expect(forward.match(/"actorUserId" uuid/g)).toHaveLength(2);
  for (const policy of [
    "AgentTask_personal_actor",
    "AgentSchedule_personal_actor",
    "personal_task_visibility",
  ]) {
    expect(forward).toContain(policy);
  }
  expect(forward.match(/AS RESTRICTIVE FOR ALL/g)).toHaveLength(3);
});

it("stops automatic reversal before modifying any actor or tenant protection", () => {
  const reverse = sql(".down.sql");
  expect(reverse).toMatch(/^DO \$\$\s+BEGIN\s+RAISE EXCEPTION 'forward_only:/);
  expect(reverse).not.toMatch(
    /\b(?:DROP|ALTER|REVOKE|TRUNCATE|DELETE|UPDATE|EXECUTE)\b/i
  );
});
