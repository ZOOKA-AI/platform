#!/usr/bin/env node
/**
 * Daily operational report (Beta Tier 1, #344) — read-only.
 *
 * Every query runs inside a READ ONLY transaction, so the database itself
 * refuses any write. Output is aggregate numbers and tool/provider names only:
 * no e-mail, no message text, no ids of people.
 *
 * Usage: DATABASE_URL=... node scripts/release/daily-ops-report.mjs
 */
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}
const scrub = (text) =>
  String(text).replaceAll(url, "<db>").replace(/postgres(ql)?:\/\/[^\s"']+/g, "<connection>");

const sql = postgres(url, { max: 1, prepare: false, connection: { application_name: "zooka-daily-ops-report" } });

const table = (rows, columns) => {
  if (rows.length === 0) return "_none_\n";
  const head = `| ${columns.join(" | ")} |\n|${columns.map(() => "---").join("|")}|\n`;
  return head + rows.map((r) => `| ${columns.map((c) => String(r[c] ?? "")).join(" | ")} |`).join("\n") + "\n";
};

// A section that cannot be read says so instead of failing the whole report.
async function section(tx, title, query, columns) {
  try {
    // Savepoint: a failing section must not abort the rest of the transaction.
    const rows = await tx.savepoint((sp) => sp.unsafe(query));
    return `### ${title}\n${table(rows, columns)}`;
  } catch (error) {
    return `### ${title}\n_unavailable: ${scrub(error.message).split("\n")[0].slice(0, 120)}_\n`;
  }
}

let failed = false;
try {
  const report = await sql.begin("isolation level repeatable read read only", async (tx) => {
    const [{ now, readonly }] = await tx`select now() as now, current_setting('transaction_read_only') as readonly`;
    if (readonly !== "on") throw new Error("transaction is not read-only; refusing to continue");
    const parts = [`## ZOOKA AI — daily operations report\n_generated ${new Date(now).toISOString()} · window: last 24 h · read-only transaction: ${readonly}_\n`];

    parts.push(await section(tx, "Accounts", `
      select (select count(*) from "User") as users,
             (select count(*) from "User" where "createdAt" > now() - interval '24 hours') as new_users_24h,
             (select count(*) from "User" where "emailVerifiedAt" is not null) as verified_users,
             (select count(*) from "Organization") as workspaces`,
      ["users", "new_users_24h", "verified_users", "workspaces"]));

    parts.push(await section(tx, "Subscriptions (plan / status)", `
      select plan, status, count(*) as n from "Subscription" group by plan, status order by n desc`,
      ["plan", "status", "n"]));

    parts.push(await section(tx, "Conversations (24 h)", `
      select (select count(*) from "Chat" where "createdAt" > now() - interval '24 hours') as new_chats,
             (select count(*) from "Message_v2" where "createdAt" > now() - interval '24 hours' and role = 'user') as user_messages,
             (select count(*) from "Message_v2" where "createdAt" > now() - interval '24 hours' and role = 'assistant') as assistant_messages`,
      ["new_chats", "user_messages", "assistant_messages"]));

    parts.push(await section(tx, "Agent executions (24 h, by status)", `
      select status, count(*) as n, round(avg("durationMs"))::int as avg_ms
      from "AgentExecution" where "startedAt" > now() - interval '24 hours'
      group by status order by n desc`,
      ["status", "n", "avg_ms"]));

    parts.push(await section(tx, "Most failing tools (24 h)", `
      select tool, count(*) as failures from "AgentExecution"
      where "startedAt" > now() - interval '24 hours' and status not in ('succeeded', 'running')
      group by tool order by failures desc limit 10`,
      ["tool", "failures"]));

    parts.push(await section(tx, "Tasks waiting (all time)", `
      select status, count(*) as n from "AgentTask"
      where status not in ('completed', 'failed', 'cancelled', 'canceled')
      group by status order by n desc`,
      ["status", "n"]));

    parts.push(await section(tx, "Scheduler (24 h)", `
      select count(*) as runs,
             count(*) filter (where status <> 'succeeded') as not_succeeded,
             coalesce(sum("failedCount"), 0) as failed_items,
             round(extract(epoch from (now() - max("startedAt"))) / 60)::int as minutes_since_last_run
      from "SchedulerRun" where "startedAt" > now() - interval '24 hours'`,
      ["runs", "not_succeeded", "failed_items", "minutes_since_last_run"]));

    parts.push(await section(tx, "Usage events (24 h)", `
      select event, count(*) as n, sum(quantity) as quantity from "UsageEvent"
      where "createdAt" > now() - interval '24 hours' group by event order by n desc limit 15`,
      ["event", "n", "quantity"]));

    parts.push(await section(tx, "Webhooks received (24 h)", `
      select provider, count(*) as n from "WebhookEvent"
      where "receivedAt" > now() - interval '24 hours' group by provider order by n desc`,
      ["provider", "n"]));

    parts.push(await section(tx, "Database", `
      select pg_size_pretty(pg_database_size(current_database())) as size,
             (select count(*) from pg_stat_activity where datname = current_database()) as connections`,
      ["size", "connections"]));

    return parts.join("\n");
  });
  console.log(report);
} catch (error) {
  console.error(`report failed: ${scrub(error instanceof Error ? error.message : String(error)).split("\n")[0]}`);
  failed = true;
} finally {
  await sql.end({ timeout: 5 });
}
process.exit(failed ? 1 : 0);
