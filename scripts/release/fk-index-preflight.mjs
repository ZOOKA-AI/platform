export const FK_INDEX_FILE = "pending/0090_fk_indexes.sql";

/** @typedef {{name: string, table: string, columns: string[], statement: string}} FkIndex */
/** @typedef {{name: string, table: string, columns: string[], status: string, index: string|null}} Inspection */

/** @param {string} text @returns {FkIndex[]} */
export function parseFkIndexes(text) {
  const names = new Set();
  const keys = new Set();
  return text.split("--> statement-breakpoint").map((part) => {
    const statement = part.replace(/^\s*--[^\n]*$/gm, "").trim();
    const match =
      /^CREATE INDEX CONCURRENTLY IF NOT EXISTS "(\w+)" ON public\."(\w+)" \(("\w+"(?:, "\w+")*)\);$/.exec(
        statement
      );
    if (!match) {
      throw new Error("Unexpected SQL in the concurrent FK index migration");
    }
    const [, name, table, list] = match;
    const columns = list.split(", ").map((column) => column.slice(1, -1));
    const key = `${table}:${[...columns].sort().join(",")}`;
    if (
      [name, table, ...columns].some((id) => id.length > 63) ||
      new Set(columns).size !== columns.length ||
      names.has(name) ||
      keys.has(key)
    ) {
      throw new Error(`Invalid or duplicated FK index target: ${name}`);
    }
    names.add(name);
    keys.add(key);
    return { name, table, columns, statement };
  });
}

async function inspect(sql, { name, table, columns }) {
  const [row] = await sql`
    WITH target AS (
      SELECT oid, relkind FROM pg_catalog.pg_class
      WHERE relnamespace = 'public'::regnamespace AND relname = ${table}
    ), cols AS (
      SELECT attnum, attcollation FROM pg_catalog.pg_attribute
      WHERE attrelid = (SELECT oid FROM target) AND attnum > 0 AND NOT attisdropped
        AND attname = ANY(${columns}::text[])
    ), indexes AS (
      SELECT c.relname AS name, i.indisvalid AND i.indisready AND i.indislive AS valid,
        am.amname = 'btree' AND i.indpred IS NULL AND i.indnkeyatts >= ${columns.length}
        AND NOT EXISTS (
          SELECT 1 FROM cols WHERE NOT EXISTS (
            SELECT 1 FROM generate_series(0, ${columns.length}::int - 1) AS p(n)
            JOIN pg_catalog.pg_opclass op ON op.oid = i.indclass[p.n] AND op.opcdefault
            WHERE i.indkey[p.n] = cols.attnum AND i.indcollation[p.n] = cols.attcollation
          )
        ) AS covers
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
      JOIN pg_catalog.pg_am am ON am.oid = c.relam WHERE i.indrelid = (SELECT oid FROM target)
    )
    SELECT (SELECT relkind FROM target) AS kind, (SELECT count(*)::int FROM cols) AS ncols,
      EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE contype = 'f'
        AND conrelid = (SELECT oid FROM target) AND cardinality(conkey) = ${columns.length}
        AND conkey @> ARRAY(SELECT attnum FROM cols)) AS fk,
      EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE relnamespace = 'public'::regnamespace
        AND relname = ${name}) AS taken,
      (SELECT name FROM indexes WHERE NOT valid AND (covers OR name = ${name}) ORDER BY name LIMIT 1) AS invalid,
      (SELECT name FROM indexes WHERE covers AND valid ORDER BY (name = ${name}) DESC, name LIMIT 1) AS covering`;
  const status = row.kind
    ? row.kind === "r"
      ? row.ncols === columns.length
        ? row.fk
          ? row.invalid
            ? "invalid_index"
            : row.taken && row.covering !== name
              ? "name_conflict"
              : row.covering
                ? "covered"
                : "create"
          : "missing_foreign_key"
        : "missing_column"
      : "unsupported_table"
    : "missing_table";
  return { table, columns, name, status, index: row.invalid ?? row.covering };
}

/** @param {import("postgres").Sql} sql @param {FkIndex[]} targets @returns {Promise<Inspection[]>} */
export function preflightFkIndexes(sql, targets) {
  return sql.begin("isolation level repeatable read read only", async (tx) => {
    const rows = [];
    for (const target of targets) {
      rows.push(await inspect(tx, target));
    }
    return rows;
  });
}

export function requireCompatible(rows) {
  const blocked = rows.filter(
    ({ status }) => status !== "covered" && status !== "create"
  );
  if (blocked.length) {
    throw new Error(
      `FK index preflight blocked: ${blocked.map((r) => `${r.name}:${r.status}${r.index ? ` (${r.index})` : ""}`).join(", ")}`
    );
  }
}

export async function applyFkIndexes(sql, targets) {
  requireCompatible(await preflightFkIndexes(sql, targets));
  let covered = 0;
  for (const target of targets) {
    const row = await inspect(sql, target);
    requireCompatible([row]);
    if (row.status === "covered") {
      covered++;
      continue;
    }
    await sql.unsafe(target.statement); // CONCURRENTLY must be outside a transaction.
    const result = await inspect(sql, target);
    requireCompatible([result]);
    if (result.status !== "covered") {
      throw new Error(`No valid index after build: ${target.name}`);
    }
  }
  return { covered, attempted: targets.length - covered };
}
