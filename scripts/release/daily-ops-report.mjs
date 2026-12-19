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
import { postgresTlsOptions } from "../../lib/db/tls-options.mjs";
import { DETAILS_HINT, PUBLIC_OUTPUT } from "./public-output.mjs";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}
const scrub = (text) =>
  String(text)
    .replaceAll(url, "<db>")
    .replace(/postgres(ql)?:\/\/[^\s"']+/g, "<connection>");

const sql = postgres(url, {
  max: 1,
  prepare: false,
  onnotice: () => undefined,
  connection: { application_name: "zooka-daily-ops-report" },
  ...postgresTlsOptions(url),
});

const table = (rows, columns) => {
  if (rows.length === 0) {
    return "_none_\n";
  }
  const head = `| ${columns.join(" | ")} |\n|${columns.map(() => "---").join("|")}|\n`;
  return (
    head +
    rows
      .map((r) => `| ${columns.map((c) => String(r[c] ?? "")).join(" | ")} |`)
      .join("\n") +
    "\n"
  );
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
  const report = await sql.begin(
    "isolation level repeatable read read only",
    async (tx) => {
      const [{ now, readonly }] =
        await tx`select now() as now, current_setting('transaction_read_only') as readonly`;
      if (readonly !== "on") {
        throw new Error("transaction is not read-only; refusing to continue");
      }
      const parts = [
        `## ZOOKA AI — daily operations report\n_generated ${new Date(now).toISOString()} · window: last 24 h · read-only transaction: ${readonly}_\n`,
      ];

      parts.push(
        await section(
          tx,
          "Accounts",
          `
      select (select count(*) from "User") as users,
             (select count(*) from "User" where "createdAt" > now() - interval '24 hours') as new_users_24h,
             (select count(*) from "User" where "emailVerifiedAt" is not null) as verified_users,
             (select count(*) from "Organization") as workspaces`,
          ["users", "new_users_24h", "verified_users", "workspaces"]
        )
      );

      parts.push(
        await section(
          tx,
          "Subscriptions (plan / status)",
          `
      select plan, status, count(*) as n from "Subscription" group by plan, status order by n desc`,
          ["plan", "status", "n"]
        )
      );

      parts.push(
        await section(
          tx,
          "Conversations (24 h)",
          `
      select (select count(*) from "Chat" where "createdAt" > now() - interval '24 hours') as new_chats,
             (select count(*) from "Message_v2" where "createdAt" > now() - interval '24 hours' and role = 'user') as user_messages,
             (select count(*) from "Message_v2" where "createdAt" > now() - interval '24 hours' and role = 'assistant') as assistant_messages`,
          ["new_chats", "user_messages", "assistant_messages"]
        )
      );

      parts.push(
        await section(
          tx,
          "Agent executions (24 h, by status)",
          `
      select status, count(*) as n, round(avg("durationMs"))::int as avg_ms
      from "AgentExecution" where "startedAt" > now() - interval '24 hours'
      group by status order by n desc`,
          ["status", "n", "avg_ms"]
        )
      );

      parts.push(
        await section(
          tx,
          "Most failing tools (24 h)",
          `
      select tool, count(*) as failures from "AgentExecution"
      where "startedAt" > now() - interval '24 hours' and status not in ('succeeded', 'running')
      group by tool order by failures desc limit 10`,
          ["tool", "failures"]
        )
      );

      parts.push(
        await section(
          tx,
          "Tasks waiting (all time)",
          `
      select status, count(*) as n from "AgentTask"
      where status not in ('completed', 'failed', 'cancelled', 'canceled')
      group by status order by n desc`,
          ["status", "n"]
        )
      );

      parts.push(
        await section(
          tx,
          "Scheduler (24 h)",
          `
      select count(*) as runs,
             count(*) filter (where status <> 'succeeded') as not_succeeded,
             coalesce(sum("failedCount"), 0) as failed_items,
             round(extract(epoch from (now() - max("startedAt"))) / 60)::int as minutes_since_last_run
      from "SchedulerRun" where "startedAt" > now() - interval '24 hours'`,
          ["runs", "not_succeeded", "failed_items", "minutes_since_last_run"]
        )
      );

      parts.push(
        await section(
          tx,
          "Usage events (24 h)",
          `
      select event, count(*) as n, sum(quantity) as quantity from "UsageEvent"
      where "createdAt" > now() - interval '24 hours' group by event order by n desc limit 15`,
          ["event", "n", "quantity"]
        )
      );

      parts.push(
        await section(
          tx,
          "Webhooks received (24 h)",
          `
      select provider, count(*) as n from "WebhookEvent"
      where "receivedAt" > now() - interval '24 hours' group by provider order by n desc`,
          ["provider", "n"]
        )
      );

      parts.push(
        await section(
          tx,
          "Database",
          `
      select pg_size_pretty(pg_database_size(current_database())) as size,
             (select count(*) from pg_stat_activity where datname = current_database()) as connections`,
          ["size", "connections"]
        )
      );

      // Platform sections: GitHub, Vercel and n8n. Each token is optional; a missing token
      // prints "unavailable" instead of silently dropping the section, so a half-empty report
      // is visible rather than misleading.
      const ghToken = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
      const vercelToken = process.env.VERCEL_TOKEN;
      const n8nKey = process.env.N8N_API_KEY;
      const n8nBase = process.env.N8N_BASE_URL;
      const repo = process.env.GITHUB_REPOSITORY || "ZOOKA-AI/platform";
      const api = async (url, headers) => {
        const response = await fetch(url, { headers });
        if (!response.ok) {
          throw new Error(`${response.status} ${response.statusText}`);
        }
        return response.json();
      };

      const ghHeaders = ghToken
        ? {
            Authorization: `Bearer ${ghToken}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "zooka-daily-ops",
          }
        : null;
      const vercelHeaders = vercelToken
        ? { Authorization: `Bearer ${vercelToken}` }
        : null;
      const n8nHeaders = n8nKey ? { "X-N8N-API-KEY": n8nKey } : null;

      const rows = [];
      try {
        if (!ghHeaders) {
          throw new Error("GH_TOKEN is not set");
        }
        const [pulls, alerts, codeql, mainRef] = await Promise.all([
          api(
            `https://api.github.com/repos/${repo}/pulls?state=open&per_page=100`,
            ghHeaders
          ),
          api(
            `https://api.github.com/repos/${repo}/dependabot/alerts?state=open&per_page=100`,
            ghHeaders
          ),
          api(
            `https://api.github.com/repos/${repo}/code-scanning/alerts?state=open&per_page=100`,
            ghHeaders
          ),
          api(
            `https://api.github.com/repos/${repo}/git/ref/heads/main`,
            ghHeaders
          ),
        ]);
        const sha = mainRef.object.sha;
        const runs = await api(
          `https://api.github.com/repos/${repo}/commits/${sha}/check-runs?per_page=100`,
          ghHeaders
        );
        const gate = runs.check_runs.find((c) => c.name === "gate");
        rows.push({
          repo,
          open_prs: pulls.length,
          dependabot_open: alerts.length,
          codeql_open: codeql.length,
          main: sha.slice(0, 10),
          main_gate: gate ? gate.conclusion || gate.status : "missing",
        });
      } catch (error) {
        rows.push({
          repo,
          open_prs: `unavailable: ${scrub(error.message).split("\n")[0]}`,
        });
      }
      parts.push(`### GitHub\n${table(rows, Object.keys(rows[0]))}`);

      const vercelRows = [];
      try {
        if (!vercelHeaders) {
          throw new Error("VERCEL_TOKEN is not set");
        }
        const project =
          process.env.VERCEL_PROJECT_ID || "prj_xj5j7HhhjGjvXU1qzA7aoXQNLW0p";
        const prod = await api(
          `https://api.vercel.com/v6/deployments?projectId=${project}&target=production&limit=1`,
          vercelHeaders
        );
        const previews = await api(
          `https://api.vercel.com/v6/deployments?projectId=${project}&limit=100`,
          vercelHeaders
        );
        const latest = prod.deployments[0] || {};
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        const previewCount = previews.deployments.filter(
          (d) => d.target !== "production" && d.createdAt > cutoff
        ).length;
        vercelRows.push({
          production_state: latest.readyState || "none",
          production_commit:
            String(latest.meta?.githubCommitSha || "").slice(0, 10) || "none",
          production_url: latest.url || "none",
          previews_24h: previewCount,
          main: (rows[0] && rows[0].main) || "unknown",
          production_matches_main:
            rows[0] &&
            rows[0].main ===
              String(latest.meta?.githubCommitSha || "").slice(0, 10)
              ? "yes"
              : "no",
        });
      } catch (error) {
        vercelRows.push({
          production_state: `unavailable: ${scrub(error.message).split("\n")[0]}`,
        });
      }
      parts.push(
        `### Vercel / Production / Preview\n${table(vercelRows, Object.keys(vercelRows[0]))}`
      );

      const n8nRows = [];
      try {
        if (!n8nHeaders || !n8nBase) {
          throw new Error("N8N_API_KEY or N8N_BASE_URL is not set");
        }
        const workflows = await api(
          `${n8nBase.replace(/\/$/, "")}/api/v1/workflows?limit=250`,
          n8nHeaders
        );
        const active = workflows.data.filter((w) => w.active).length;
        n8nRows.push({
          workflows: workflows.data.length,
          active,
          inactive: workflows.data.length - active,
        });
      } catch (error) {
        n8nRows.push({
          workflows: `unavailable: ${scrub(error.message).split("\n")[0]}`,
        });
      }
      parts.push(`### n8n\n${table(n8nRows, Object.keys(n8nRows[0]))}`);

      return parts.join("\n");
    }
  );

  if (PUBLIC_OUTPUT) {
    // GitHub (a public repository): whether it worked, never the figures. Details are for admins.
    const sections = (report.match(/^### /gm) ?? []).length;
    const unreadable = (report.match(/unavailable|could not be read/gi) ?? [])
      .length;
    console.log(
      `REPORT_OK sections=${sections} unreadable=${unreadable}. ${DETAILS_HINT}`
    );
  } else {
    console.log(report);
  }
} catch (error) {
  console.error(
    `report failed: ${PUBLIC_OUTPUT ? "details withheld from the public log" : scrub(error instanceof Error ? error.message : String(error)).split("\n")[0]}`
  );
  failed = true;
} finally {
  await sql.end({ timeout: 5 });
}
process.exit(failed ? 1 : 0);
