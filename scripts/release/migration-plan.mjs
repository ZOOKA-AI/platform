// Production migration helper. Read-only unless --apply is given.
//
// Production was built without drizzle's tracking table (drizzle.__drizzle_migrations), so the
// journal cannot say what is applied. Instead this reads every migration file, finds the tables it
// creates, and checks whether those tables exist in the target database.
//
//   node scripts/release/migration-plan.mjs                 -> plan: list migrations whose tables are missing
//   node scripts/release/migration-plan.mjs --apply a.sql,b.sql -> run exactly those files, in order,
//                                                             each in its own transaction, except 0090_fk_indexes.sql
//                                                             (one autocommit statement at a time), then re-plan
//
// The connection string comes from DATABASE_URL and is never printed.
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { postgresTlsOptions } from "../../lib/db/tls-options.mjs";
import {
  applyFkIndexes,
  FK_INDEX_FILE,
  parseFkIndexes,
  preflightFkIndexes,
  requireCompatible,
} from "./fk-index-preflight.mjs";
import { DETAILS_HINT, PUBLIC_OUTPUT, publicError } from "./public-output.mjs";
import { applySettingsMigration } from "./settings-migration.mjs";

const DIR = "lib/db/migrations";
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const applyArg = process.argv.indexOf("--apply");
const toApply =
  applyArg === -1
    ? []
    : (process.argv[applyArg + 1] ?? "")
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);

function migrationFiles() {
  const top = readdirSync(DIR).filter(
    (f) => f.endsWith(".sql") && !f.endsWith(".down.sql")
  );
  const pending = readdirSync(path.join(DIR, "pending"))
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .map((f) => `pending/${f}`);
  return [...top.sort(), ...pending.sort()];
}

function createdTables(text) {
  const names = new Set();
  for (const match of text.matchAll(
    /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?(\w+)"?\.)?"?(\w+)"?/gi
  )) {
    names.add(`${match[1] ?? "public"}.${match[2]}`);
  }
  return [...names];
}

function resolveFile(name) {
  const clean = name.replace(/^lib\/db\/migrations\//, "");
  if (!/^(pending\/)?[\w-]+\.sql$/.test(clean)) {
    throw new Error(`Not a migration file name: ${name}`);
  }
  return path.join(DIR, clean);
}

const sql = postgres(url, {
  max: 1,
  prepare: false,
  onnotice: () => undefined,
  ...postgresTlsOptions(url),
});

async function plan(label) {
  const rows = [];
  for (const file of migrationFiles()) {
    if (file === FK_INDEX_FILE) {
      const targets = parseFkIndexes(
        readFileSync(path.join(DIR, file), "utf8")
      );
      const report = await preflightFkIndexes(sql, targets);
      const missing = report
        .filter((row) => row.status !== "covered")
        .map((row) => `${row.name} (${row.status})`);
      if (missing.length) {
        rows.push({ file, missing });
      }
      continue;
    }
    const tables = createdTables(readFileSync(path.join(DIR, file), "utf8"));
    if (tables.length === 0) {
      continue;
    }
    const missing = [];
    for (const table of tables) {
      const [{ present }] =
        await sql`select to_regclass(${`"${table.split(".")[0]}"."${table.split(".")[1]}"`}) is not null as present`;
      if (!present) {
        missing.push(table);
      }
    }
    if (missing.length) {
      rows.push({ file, missing });
    }
  }
  // A machine-readable count for the workflows; never a name.
  console.log(`PENDING_FILES=${rows.length}`);
  if (PUBLIC_OUTPUT) {
    // GitHub (a public repository): the count only.
    console.log(
      `${label}: ${rows.length === 0 ? "nothing pending" : `${rows.length} migration file(s) pending. ${DETAILS_HINT}`}`
    );
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `## ${label}\n\n${rows.length} migration file(s) pending. ${DETAILS_HINT}\n\n`
      );
    }
    return rows;
  }
  console.log(`\n${label}`);
  if (rows.length === 0) {
    console.log("Every table created by a migration file exists.");
  }
  for (const row of rows) {
    console.log(`  - ${row.file}: missing ${row.missing.join(", ")}`);
  }
  console.log(
    "Note: other files that only grant or alter (no CREATE TABLE) are not detectable here; name them explicitly when applying."
  );
  return rows;
}

try {
  if (process.argv.includes("--preflight-fk-indexes")) {
    if (applyArg !== -1) {
      throw new Error("Read-only FK preflight cannot be combined with --apply");
    }
    const targets = parseFkIndexes(
      readFileSync(resolveFile(FK_INDEX_FILE), "utf8")
    );
    const rows = await preflightFkIndexes(sql, targets);
    if (PUBLIC_OUTPUT) {
      const byStatus = Object.create(null);
      for (const { status } of rows) {
        byStatus[status] = (byStatus[status] ?? 0) + 1;
      }
      console.log(
        `FK preflight: ${Object.entries(byStatus)
          .map(([status, n]) => `${status}=${n}`)
          .join(" ")}`
      );
    } else {
      console.table(
        rows.map(({ table, columns, name, status, index }) => ({
          table,
          columns: columns.join(","),
          name,
          status,
          index,
        }))
      );
    }
    requireCompatible(rows);
  } else {
    await plan("Plan (read-only)");
  }
  if (toApply.length) {
    for (const [position, name] of toApply.entries()) {
      // Public log: the file's position, never its name.
      const shown = PUBLIC_OUTPUT
        ? `file ${position + 1}/${toApply.length}`
        : name;
      const file = resolveFile(name);
      const contents = readFileSync(file, "utf8");
      if (file === resolveFile(FK_INDEX_FILE)) {
        const { covered, attempted } = await applyFkIndexes(
          sql,
          parseFkIndexes(contents)
        );
        console.log(
          `Verified ${shown}: ${covered} already covered, ${attempted} built or covered during apply.`
        );
        continue;
      }
      const statements = contents
        .split("--> statement-breakpoint")
        .map((s) => s.trim())
        .filter(Boolean);
      let result;
      try {
        result = await sql.begin(async (tx) => {
          const settings = await applySettingsMigration(tx, name, contents);
          if (settings !== null) {
            return settings;
          }
          for (const statement of statements) {
            await tx.unsafe(statement);
          }
        });
      } catch (error) {
        if (!PUBLIC_OUTPUT) {
          throw error;
        }
        // The database's message can name tables; the public log gets the SQLSTATE only.
        console.log(
          `Apply failed on ${shown}: ${publicError(error)}. Nothing in this file was committed.`
        );
        process.exitCode = 1;
        break;
      }
      console.log(
        result === "verified"
          ? `Verified ${shown} (already installed).`
          : `Applied ${shown} (${statements.length} statement(s)).`
      );
    }
    await plan("Plan after apply");
  }
} catch (error) {
  if (!PUBLIC_OUTPUT) {
    throw error;
  }
  console.log(`Migration helper failed: ${publicError(error)}.`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
