#!/usr/bin/env node
/**
 * Backup → isolated restore drill (Beta Tier 1, #344).
 *
 * Reads production (SOURCE_URL) only. Takes one consistent snapshot, dumps the
 * `public` schema with pg_dump using that snapshot, restores the dump into a
 * throwaway PostgreSQL (TARGET_URL, the job's own service container), then
 * compares every table between the snapshot and the restored copy: row count
 * and an order-independent checksum of the rows.
 *
 * Never writes to SOURCE_URL. Refuses a TARGET_URL that is not local.
 * Prints table names, counts, durations and match results only — no row data.
 * The dump file stays on the runner and is deleted at the end.
 */
import { execFile } from "node:child_process";
import { rm, stat, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import postgres from "postgres";
import { postgresTlsOptions } from "../../lib/db/tls-options.mjs";
import { withLibpqTls } from "./libpq-tls.mjs";
import { PUBLIC_OUTPUT } from "./public-output.mjs";
import {
  drillGrantsClear,
  policyBindings,
  policyBindingsMatch,
  prepareDrillRoles,
} from "./restore-policies.mjs";

const run = promisify(execFile);
const SOURCE_URL = process.env.SOURCE_URL;
const TARGET_URL = process.env.TARGET_URL;
const DUMP = "/tmp/restore-drill.dump";

if (!SOURCE_URL || !TARGET_URL) {
  console.error("SOURCE_URL and TARGET_URL are required");
  process.exit(1);
}
if (!/@(127\.0\.0\.1|localhost)(:\d+)?\//.test(TARGET_URL)) {
  console.error(
    "Refusing: TARGET_URL must be the job's local throwaway database"
  );
  process.exit(1);
}
if (/@(127\.0\.0\.1|localhost)(:\d+)?\//.test(SOURCE_URL)) {
  console.error(
    "Refusing: SOURCE_URL is local; this drill must read production"
  );
  process.exit(1);
}

// Per-table fingerprint: exact row count and an order-independent checksum
// (sum of per-row hashes), so row order after restore does not matter.
const FINGERPRINT = (table) => `
  SELECT count(*)::bigint AS rows,
         coalesce(sum(('x' || substr(md5(t::text), 1, 15))::bit(60)::bigint), 0)::text AS checksum
  FROM public.${table} AS t`;

async function fingerprints(sql, tables) {
  const out = {};
  for (const table of tables) {
    const quoted = `"${table.replaceAll('"', '""')}"`;
    const [row] = await sql.unsafe(FINGERPRINT(quoted));
    out[table] = { rows: Number(row.rows), checksum: row.checksum };
  }
  return out;
}

// Never print a connection string, even inside a child-process error.
const scrub = (text) =>
  String(text)
    .replaceAll(SOURCE_URL, "<source>")
    .replaceAll(TARGET_URL, "<target>")
    .replace(/postgres(ql)?:\/\/[^\s"']+/g, "<connection>");

const seconds = (start) => ((performance.now() - start) / 1000).toFixed(1);

const source = postgres(SOURCE_URL, {
  max: 1,
  prepare: false,
  onnotice: () => undefined,
  idle_timeout: 0,
  connection: { application_name: "zooka-restore-drill" },
  ...postgresTlsOptions(SOURCE_URL),
});
const target = postgres(TARGET_URL, { max: 1, onnotice: () => undefined });
let failed = false;

try {
  const [{ version }] =
    await source`select current_setting('server_version') as version`;
  if (!PUBLIC_OUTPUT) {
    console.log(`source server version: ${version}`);
  }

  // One snapshot for both the dump and the source fingerprints.
  const reserved = await source.reserve();
  await reserved`begin isolation level repeatable read, read only`;
  const [{ snapshot }] =
    await reserved`select pg_export_snapshot() as snapshot`;
  const tables = (
    await reserved`
      select tablename from pg_tables where schemaname = 'public' order by tablename`
  ).map((r) => r.tablename);
  console.log(`tables in public: ${tables.length}`);

  const dumpStart = performance.now();
  let usedSnapshot = true;
  await withLibpqTls(SOURCE_URL, async (env) => {
    const options = { maxBuffer: 64 * 1024 * 1024, ...(env ? { env } : {}) };
    try {
      await run(
        "pg_dump",
        [
          "--format=custom",
          "--schema=public",
          "--no-owner",
          "--no-privileges",
          `--snapshot=${snapshot}`,
          `--file=${DUMP}`,
          SOURCE_URL,
        ],
        options
      );
    } catch (error) {
      // Connection poolers can refuse an imported snapshot; fall back to pg_dump's own.
      usedSnapshot = false;
      console.log(
        PUBLIC_OUTPUT
          ? "snapshot import not available; dumping with pg_dump's own snapshot"
          : `snapshot import not available (${scrub(String(error.stderr ?? error.message).split("\n")[0]).slice(0, 160)}); dumping with pg_dump's own snapshot`
      );
      await run(
        "pg_dump",
        [
          "--format=custom",
          "--schema=public",
          "--no-owner",
          "--no-privileges",
          `--file=${DUMP}`,
          SOURCE_URL,
        ],
        options
      );
    }
  });
  const dumpSeconds = seconds(dumpStart);
  const { size } = await stat(DUMP);
  console.log(
    `dump: ${PUBLIC_OUTPUT ? "" : `${(size / 1024 / 1024).toFixed(2)} MiB `}in ${dumpSeconds}s (consistent snapshot: ${usedSnapshot})`
  );

  const sourceBindings = await reserved.unsafe(policyBindings);
  const sourcePrints = await fingerprints(reserved, tables);
  await reserved`commit`;
  reserved.release();

  await target.unsafe(prepareDrillRoles());

  // Supabase provides auth.uid()/auth.role()/auth.jwt(), which some production policies
  // reference. The throwaway target gets inert stand-ins so those policies restore too.
  await target.unsafe(`
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid language sql stable as 'select null::uuid';
    create or replace function auth.role() returns text language sql stable as 'select null::text';
    create or replace function auth.jwt() returns jsonb language sql stable as 'select null::jsonb';`);

  // Extensions living in public (e.g. pgvector's `vector` type) are not part of a
  // --schema=public dump: create the same ones in the target first.
  const extensions = await source`
    select e.extname, n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace
    where n.nspname = 'public' order by e.extname`;
  for (const { extname } of extensions) {
    try {
      await target.unsafe(
        `create extension if not exists "${extname.replaceAll('"', '""')}" schema public`
      );
      if (!PUBLIC_OUTPUT) {
        console.log(`extension in target: ${extname}`);
      }
    } catch (error) {
      if (!PUBLIC_OUTPUT) {
        console.log(
          `extension unavailable in target: ${extname} (${scrub(error.message).split("\n")[0].slice(0, 80)})`
        );
      }
    }
  }

  // Restore everything except creating the schema "public" itself (it exists, with the extensions).
  const { stdout: toc } = await run("pg_restore", ["--list", DUMP], {
    maxBuffer: 64 * 1024 * 1024,
  });
  const LIST = "/tmp/restore-drill.list";
  await writeFile(
    LIST,
    toc
      .split("\n")
      .filter((line) => !/ SCHEMA - public /.test(line))
      .join("\n")
  );

  const restoreStart = performance.now();
  let restoreWarnings = "";
  try {
    await run(
      "pg_restore",
      [
        "--no-owner",
        "--no-privileges",
        "--exit-on-error",
        `--use-list=${LIST}`,
        `--dbname=${TARGET_URL}`,
        DUMP,
      ],
      { maxBuffer: 64 * 1024 * 1024 }
    );
  } catch (error) {
    restoreWarnings = scrub(
      String(error.stderr ?? error.message)
        .split("\n")
        .filter(Boolean)
        .slice(0, 5)
        .join(" | ")
    );
    failed = true;
  }
  const restoreSeconds = seconds(restoreStart);
  // pg_restore's messages name relations: the public log gets whether it failed, not the text.
  console.log(
    `restore: ${restoreSeconds}s${restoreWarnings ? (PUBLIC_OUTPUT ? " — ERRORS (details withheld from the public log)" : ` — ERRORS: ${restoreWarnings}`) : ""}`
  );

  const targetBindings = await target.unsafe(policyBindings);
  const bindingsMatch = policyBindingsMatch(sourceBindings, targetBindings);
  console.log(
    `restore: policy bindings, expressions and RLS flags match: ${bindingsMatch}`
  );
  if (!bindingsMatch) {
    failed = true;
  }
  const [{ clear }] = await target.unsafe(drillGrantsClear);
  console.log(`restore: isolated table and column grants clear: ${clear}`);
  if (clear !== true) {
    failed = true;
  }
  const targetPrints = await fingerprints(target, tables.filter(Boolean));
  let mismatches = 0;
  if (!PUBLIC_OUTPUT) {
    console.log(
      "\n| table | rows (production snapshot) | rows (restored) | checksum |"
    );
    console.log("|---|---|---|---|");
  }
  for (const table of tables) {
    const a = sourcePrints[table];
    const b = targetPrints[table];
    const sameRows = b && a.rows === b.rows;
    const sameSum = b && a.checksum === b.checksum;
    if (!sameRows || !sameSum) {
      mismatches += 1;
    }
    if (!PUBLIC_OUTPUT) {
      console.log(
        `| ${table} | ${a.rows} | ${b ? b.rows : "missing"} | ${sameSum ? "match" : "DIFF"} |`
      );
    }
  }
  const totalRows = tables.reduce((n, t) => n + sourcePrints[t].rows, 0);
  // Public log: no table names and no row totals (business data), only whether the restore matched.
  console.log(
    `\nsummary: ${tables.length} tables, ${PUBLIC_OUTPUT ? "" : `${totalRows} rows, `}mismatches ${mismatches}, dump ${dumpSeconds}s, restore ${restoreSeconds}s, recovery total ${(Number(dumpSeconds) + Number(restoreSeconds)).toFixed(1)}s`
  );
  if (mismatches > 0) {
    failed = true;
  }
  if (!usedSnapshot) {
    console.log(
      "note: without a shared snapshot, rows written during the dump can show as DIFF on busy tables"
    );
  }
} catch (error) {
  console.error(
    `drill failed: ${PUBLIC_OUTPUT ? "details withheld from the public log" : scrub(error instanceof Error ? error.message.split("\n")[0] : String(error))}`
  );
  failed = true;
} finally {
  await rm(DUMP, { force: true });
  await rm("/tmp/restore-drill.list", { force: true });
  await source.end({ timeout: 5 });
  await target.end({ timeout: 5 });
}
process.exit(failed ? 1 : 0);
