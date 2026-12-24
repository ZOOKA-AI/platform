import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  applyFkIndexes,
  parseFkIndexes,
  preflightFkIndexes,
} from "../../scripts/release/fk-index-preflight.mjs";
import { requireTestFixture } from "./require-test-fixture";

const migration = readFileSync(
  join(process.cwd(), "lib/db/migrations/pending/0090_fk_indexes.sql"),
  "utf8"
);

// Production audit, workflow run 46357444733, job 141644739673.
const auditedKeys = [
  "AgentApproval.taskId",
  "AgentApproval.requestedBy",
  "AgentChannel.createdBy",
  "AgentDecision.taskId",
  "AgentDecision.agentId",
  "AgentDeployment.agentId",
  "AgentExecution.agentId",
  "AgentMessage.organizationId",
  "AgentSchedule.agentId",
  "BrowserSession.projectId,organizationId",
  "BrowserSession.taskId",
  "Document.userId",
  "Invitation.invitedBy",
  "MailAttachment.organizationId",
  "MailDraft.mailAddressId",
  "MailDraft.userId",
  "MailMessage.mailAddressId",
  "Organization.ownerId",
  "PasswordResetToken.userId",
  "ProjectDocument.projectId",
  "Stream.chatId",
  "StudioAsset.projectId,organizationId",
  "StudioAsset.parentAssetId",
  "Suggestion.userId",
  "Suggestion.documentId,documentCreatedAt",
  "TikTokConnection.userId",
  "TikTokPublishEvent.userId",
  "TikTokPublishEvent.organizationId",
  "TikTokPublishJob.userId",
  "TikTokUpload.userId",
  "UsageEvent.userId",
  "Vote_v2.messageId",
  "Vote.messageId",
  "WorkspaceSecret.createdBy",
  "WorkspaceSkill.createdBy",
  "file.uploaded_by",
  "integration_audit.user_id",
].sort();

test("the audited foreign keys have one distinct, concurrent, standalone index each", () => {
  const statements = migration
    .replace(/^--(?!>).*$/gm, "")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(Boolean);
  const names = new Set<string>();
  const keys: string[] = [];

  for (const statement of statements) {
    const match =
      /^CREATE INDEX CONCURRENTLY IF NOT EXISTS "(\w+)" ON public\."(\w+)" \((("[\w]+"(?:, )?)+)\);$/.exec(
        statement
      );
    assert.ok(
      match,
      `not a standalone concurrent index statement: ${statement}`
    );
    const [, name, table, columns] = match;
    assert.ok(name.length <= 63, `${name} would be truncated by PostgreSQL`);
    assert.ok(!names.has(name), `duplicate index name: ${name}`);
    names.add(name);
    keys.push(`${table}.${columns.replaceAll('"', "").replaceAll(" ", "")}`);
  }

  assert.deepEqual(keys.sort(), auditedKeys);
  assert.equal(new Set(keys).size, keys.length, "duplicate index targets");
});

test("the audited migration is recognized by release planning but excluded from automatic selfhost migrations", () => {
  const plan = readFileSync("scripts/release/migration-plan.mjs", "utf8");
  const selfhost = readFileSync("scripts/selfhost/migrate.ts", "utf8");
  expect(plan).toContain("if (file === FK_INDEX_FILE)");
  expect(plan).toMatch(
    /report\s*\.filter\(\(row\) => row.status !== "covered"\)/
  );
  expect(selfhost).toMatch(
    /if \(file === "0090_fk_indexes.sql"\)\s*\{\s*continue;\s*\}/
  );
});

const adminUrl = process.env.QUOTA_PG_URL;
describe.skipIf(!adminUrl)("FK index rollout on disposable PostgreSQL", () => {
  const name = `fk_test_${randomUUID().replaceAll("-", "")}`;
  const targets = parseFkIndexes(migration);
  let root: postgres.Sql,
    db: postgres.Sql,
    builder: postgres.Sql,
    writer: postgres.Sql;
  const target = (index: string, columns: string, table = "Child") =>
    parseFkIndexes(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "${index}" ON public."${table}" (${columns});`
    )[0];

  beforeAll(async () => {
    const url = new URL(requireTestFixture(adminUrl));
    if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
      throw new Error("local test server required");
    }
    root = postgres(url.href, { max: 1, onnotice: () => undefined });
    await root`CREATE DATABASE ${root(name)}`;
    url.pathname = `/${name}`;
    const connect = () =>
      postgres(url.href, { max: 1, onnotice: () => undefined });
    db = connect();
    builder = connect();
    writer = connect();
    await db`CREATE TABLE parent (a int PRIMARY KEY, b int, UNIQUE (a, b))`;
    await db`CREATE TABLE "Child" (a int REFERENCES parent(a), b int, extra int, FOREIGN KEY (a,b) REFERENCES parent(a,b))`;
  });
  afterAll(async () => {
    await Promise.all([db?.end(), builder?.end(), writer?.end()]);
    if (root) {
      try {
        await root`DROP DATABASE IF EXISTS ${root(name)}`;
      } finally {
        await root.end();
      }
    }
  });

  test("all 37 statements run concurrently outside transactions and a second run preserves their OIDs", async () => {
    const tables = new Map<string, Set<string>>();
    for (const t of targets) {
      const cols = tables.get(t.table) ?? new Set<string>();
      for (const col of t.columns) {
        cols.add(col);
      }
      tables.set(t.table, cols);
    }
    for (const [table, cols] of tables) {
      await db.unsafe(
        `CREATE TABLE "${table}" (${[...cols].map((c) => `"${c}" int`).join(",")})`
      );
    }
    for (const t of targets) {
      const cols = t.columns.map((c: string) => `"${c}"`).join(",");
      await db.unsafe(
        `ALTER TABLE "${t.table}" ADD FOREIGN KEY (${cols}) REFERENCES parent(${t.columns.length === 1 ? "a" : "a,b"})`
      );
    }
    const before = await preflightFkIndexes(db, targets);
    expect(before).toHaveLength(37);
    expect(before.every((r) => r.status === "create")).toBe(true);
    await applyFkIndexes(db, targets);
    const oids = () =>
      db`SELECT oid FROM pg_class WHERE relname = ANY(${targets.map((t) => t.name)}::text[]) ORDER BY oid`;
    const ids = await oids();
    expect(ids).toHaveLength(37);
    await applyFkIndexes(db, targets);
    expect(await oids()).toEqual(ids);
  });

  test("rejects incompatible targets before creating even the first valid index", async () => {
    const list = [
      target("first_build", '"a"'),
      target("absent_table", '"a"', "Missing"),
      target("absent_col", '"not_here"'),
      target("not_an_fk", '"extra"'),
    ];
    expect((await preflightFkIndexes(db, list)).map((r) => r.status)).toEqual([
      "create",
      "missing_table",
      "missing_column",
      "missing_foreign_key",
    ]);
    await expect(applyFkIndexes(db, list)).rejects.toThrow(/missing_table/);
    expect(
      (await db`SELECT to_regclass('public.first_build') AS found`)[0].found
    ).toBeNull();
  });

  test("uses equivalent and leading covering keys, not partial, INCLUDE-only or colliding names", async () => {
    const pair = target("child_pair", '"a", "b"');
    await db`CREATE INDEX child_partial ON "Child"(a,b) WHERE extra IS NOT NULL`;
    await db`CREATE INDEX child_include ON "Child"(extra) INCLUDE (a,b)`;
    expect((await preflightFkIndexes(db, [pair]))[0].status).toBe("create");
    await db`CREATE INDEX child_reversed ON "Child"(b,a,extra)`;
    expect((await preflightFkIndexes(db, [pair]))[0]).toMatchObject({
      status: "covered",
      index: "child_reversed",
    });
    await applyFkIndexes(db, [pair]);
    expect(
      (await db`SELECT to_regclass('public.child_pair') AS found`)[0].found
    ).toBeNull();
    const collision = target("child_include", '"a", "b"');
    await expect(applyFkIndexes(db, [collision])).rejects.toThrow(
      /name_conflict/
    );
    await db`DROP INDEX child_reversed, child_include, child_partial`;
  });

  test("an interrupted concurrent build fails closed until its invalid index is repaired", async () => {
    const first = target("kept_index", '"a"'),
      second = target("interrupted_index", '"a", "b"');
    await applyFkIndexes(db, [first]);
    const kept = (await db`SELECT 'kept_index'::regclass::oid AS oid`)[0].oid;
    const [{ pid }] = await builder`SELECT pg_backend_pid() AS pid`;
    let release!: () => void;
    let locked!: () => void;
    const lockReady = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const unlock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const locker = writer.begin(async (tx) => {
      await tx`LOCK TABLE "Child" IN ROW EXCLUSIVE MODE`;
      locked();
      await unlock;
    });
    await lockReady;
    const result = applyFkIndexes(builder, [second]).then(
      () => null,
      (error: unknown) => error
    );
    try {
      let waiting = false;
      for (let i = 0; i < 150 && !waiting; i++) {
        waiting =
          (
            await db`SELECT 1 FROM pg_stat_progress_create_index WHERE pid = ${pid}
          AND relid = 'public."Child"'::regclass AND phase LIKE 'waiting for writers%'`
          ).length > 0;
        if (!waiting) {
          await delay(30);
        }
      }
      expect(waiting).toBe(true);
      await db`SELECT pg_cancel_backend(${pid})`;
      expect(await result).toMatchObject({ code: "57014" });
    } finally {
      release();
      await locker;
      await result;
    }
    await expect(applyFkIndexes(db, [first, second])).rejects.toThrow(
      /invalid_index/
    );
    await db`DROP INDEX CONCURRENTLY interrupted_index`; // Operator repair in the fixture only.
    await applyFkIndexes(db, [first, second]);
    expect(
      (await preflightFkIndexes(db, [first, second])).map((r) => r.status)
    ).toEqual(["covered", "covered"]);
    expect((await db`SELECT 'kept_index'::regclass::oid AS oid`)[0].oid).toBe(
      kept
    );
  });
});
