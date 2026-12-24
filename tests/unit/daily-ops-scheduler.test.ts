import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import {
  schedulerColumns,
  schedulerQuery,
} from "../../scripts/release/scheduler-report.mjs";

const pg = new PGlite();

beforeAll(async () => {
  await pg.exec(`create table "SchedulerRun" (
    "startedAt" timestamp not null, status text not null, detail json,
    "claimedCount" int not null, "succeededCount" int not null,
    "failedCount" int not null, "skippedCount" int not null
  )`);
});
beforeEach(async () => {
  await pg.exec('truncate "SchedulerRun"');
});
afterAll(async () => {
  await pg.close();
});

async function report() {
  await pg.exec("begin read only");
  try {
    return await pg.query(schedulerQuery);
  } finally {
    await pg.exec("rollback");
  }
}

test("no current runs differs from an empty finished pass", async () => {
  await pg.exec(`insert into "SchedulerRun" values
    (now() - interval '25 hours', 'finished', '{"config":{}}', 2, 2, 0, 0)`);
  const { rows, fields } = await report();
  expect(fields.map((field) => field.name)).toEqual(schedulerColumns);
  expect(rows).toEqual([]);
  await pg.exec(`insert into "SchedulerRun" values
    (now() - interval '10 minutes', 'finished', '{"config":{}}', 0, 0, 0, 0)`);
  expect((await report()).rows).toEqual([
    {
      scope: "global",
      status: "finished",
      runs: 1,
      empty_runs: 1,
      runs_with_success: 0,
      succeeded_items: 0,
      failed_items: 0,
      skipped_items: 0,
      materialise_errors: 0,
      minutes_since_last_run: 10,
    },
  ]);
});

test("separates manual work and keeps task outcomes distinct from pass status", async () => {
  await pg.exec(`insert into "SchedulerRun" values
    (now() - interval '30 minutes', 'finished', '{"config":{}}', 1, 0, 0, 1),
    (now() - interval '20 minutes', 'finished', '{"config":{}}', 3, 2, 1, 0),
    (now() - interval '15 minutes', 'finished', '{"config":{},"materialiseError":"fixture-failure"}', 1, 0, 1, 0),
    (now(), 'finished', '{"config":{"organizationId":"fixture-org"}}', 1, 1, 0, 0)`);
  const { rows } = await report();
  expect(rows).toMatchObject([
    {
      scope: "global",
      status: "finished",
      runs: 3,
      empty_runs: 0,
      runs_with_success: 1,
      succeeded_items: 2,
      failed_items: 2,
      skipped_items: 1,
      materialise_errors: 1,
      minutes_since_last_run: 15,
    },
    {
      scope: "workspace_manual",
      status: "finished",
      runs: 1,
      runs_with_success: 1,
      succeeded_items: 1,
      minutes_since_last_run: 0,
    },
  ]);
  expect(JSON.stringify(rows)).not.toContain("fixture-");
});

test("does not promote running, idle, failed or unrecognized records to a finished pass", async () => {
  await pg.exec(`insert into "SchedulerRun" values
    (now(), 'failed', '{"config":{}}', 0, 0, 0, 0),
    (now(), 'idle', '{"config":{}}', 0, 0, 0, 0),
    (now(), 'running', null, 0, 0, 0, 0),
    (now(), 'fixture-status', '{}', 0, 0, 0, 0),
    (now(), 'failed', '{"config":{"organizationId":"fixture-org"}}', 0, 0, 0, 0)`);
  const { rows } = await report();
  expect(rows).toMatchObject([
    { scope: "global", status: "failed" },
    { scope: "global", status: "idle" },
    { scope: "unknown", status: "running" },
    { scope: "unknown", status: "unknown" },
    { scope: "workspace_manual", status: "failed" },
  ]);
  for (const row of rows) {
    expect(row).toMatchObject({ runs: 1, empty_runs: 0, runs_with_success: 0 });
  }
  expect(JSON.stringify(rows)).not.toContain("fixture-");
});
