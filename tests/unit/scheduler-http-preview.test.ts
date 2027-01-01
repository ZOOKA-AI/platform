import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import postgres from "postgres";
import { expect, test, vi } from "vitest";
import { agentActorFixtureColumns } from "./agent-actor-fixture";
import { createGateQueueDatabase, inQueueGate } from "./queue-disposable-pg";

vi.mock("@/lib/db/pool-lifecycle", () => ({
  holdUntilIdle: () => undefined,
  poolLifecycleOptions: () => ({}),
}));

// Exercise the built Next.js route on a separate loopback server. The runner
// discards the entire PostgreSQL service after this job. Never use a hosted URL.
test("HTTP scheduler recovers a read, respects approval and never replays a charged write", {
  skip: !inQueueGate,
  timeout: 90_000,
}, async () => {
  const { adminUrl } = await createGateQueueDatabase(
    "zooka_scheduler_http_test"
  );
  const db = postgres(adminUrl, { max: 2, onnotice: () => undefined });
  const org = randomUUID();
  const agent = randomUUID();
  const read = randomUUID();
  const paid = randomUUID();
  const token = randomUUID();
  const directToken = randomUUID();
  const origin = "http://127.0.0.1:31857";
  let server: ReturnType<typeof spawn> | undefined;
  try {
    await db.unsafe(
      'CREATE TABLE "User" (id uuid PRIMARY KEY); CREATE TABLE "Organization" (id uuid PRIMARY KEY);'
    );
    for (const migration of [
      "0027_agent_command_center.sql",
      "0028_workspace_skills.sql",
      "pending/0028_agent_tenant_scope.sql",
      "pending/0034_agent_execution.sql",
      "pending/0035_worker_lease_and_scheduler.sql",
      "pending/0038_schedule_and_agent_model.sql",
      "pending/0040_agent_tools_and_instructions.sql",
      "pending/0041_workspace_projects.sql",
      "pending/0070_agent_permissions.sql",
      "pending/0077_credit_ledger.sql",
    ]) {
      await db.unsafe(
        readFileSync(
          join(process.cwd(), "lib/db/migrations", migration),
          "utf8"
        )
      );
    }
    await db.unsafe(agentActorFixtureColumns);
    await db`INSERT INTO "Organization" (id) VALUES (${org})`;
    await db`INSERT INTO "WorkspaceSkill" ("organizationId",name,description,instructions)
      VALUES (${org},'recovery-check','Synthetic test','Read this isolated fixture')`;
    await db`INSERT INTO "AgentIdentity" (id,"organizationId",slug,"displayName",role,"keyHash","allowedTools",scopes)
      VALUES (${agent},${org},'queue-preview','Queue preview','worker',${randomUUID()},'["load_skill"]','["task:claim","task:report"]')`;
    await db`INSERT INTO "AgentTask" (id,"organizationId","ownerAgentId",title,instruction,status,"approvalRequired",payload)
      VALUES (${read},${org},${agent},'read','read','in_progress',true,'{"tool":"load_skill","name":"recovery-check"}'),
             (${paid},${org},${agent},'media','media','in_progress',false,'{"tool":"studio_ai_generate"}')`;
    await db`INSERT INTO "AgentApproval" ("taskId","organizationId",reason,status)
      VALUES (${read},${org},'approval required','pending')`;
    await db`INSERT INTO "AgentExecution" ("taskId","organizationId","agentId",tool,attempt,status,"leaseExpiresAt")
      VALUES (${read},${org},${agent},'load_skill',1,'running',now()-interval '5 minutes'),
             (${paid},${org},${agent},'studio_ai_generate',1,'running',now()-interval '5 minutes')`;

    // Model a debit already committed before the worker disappeared.
    const credits = await import("@/lib/saas/credits");
    const { useCreditsDatabase: configureCreditsDatabase } = credits;
    configureCreditsDatabase(adminUrl);
    const debit = {
      organizationId: org,
      credits: 10,
      key: `spend:${paid}`,
      reference: paid,
    };
    expect(
      await credits.grantCredits({
        organizationId: org,
        credits: 100,
        key: `topup:${org}`,
      })
    ).toMatchObject({ ok: true });
    expect(await credits.spendCredits(debit)).toMatchObject({
      ok: true,
      duplicate: false,
      balance: 90,
    });

    // Deliberately do not inherit provider credentials or cloud connection variables.
    server = spawn(
      process.execPath,
      [
        join(process.cwd(), "node_modules/next/dist/bin/next"),
        "start",
        "-H",
        "127.0.0.1",
        "-p",
        "31857",
      ],
      {
        stdio: "ignore",
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "production",
          NEXT_TELEMETRY_DISABLED: "1",
          DATABASE_URL: adminUrl,
          POSTGRES_URL: adminUrl,
          DATABASE_URL_PLATFORM: adminUrl,
          AUTH_SECRET: randomUUID(),
          CRON_SECRET: token,
          SCHEDULER_TOKEN: directToken,
          TENANT_RLS_ENABLED: "off",
          PAID_GENERATION_ENABLED: "false",
          EVOLUTION_ORG_IDS: "",
          ALERT_WEBHOOK_URL: "",
        },
      }
    );
    let ready = false;
    for (let i = 0; i < 100 && server.exitCode === null; i++) {
      const ping = await fetch(`${origin}/ping`, {
        signal: AbortSignal.timeout(1000),
        redirect: "error",
      }).catch(() => null);
      if (ping?.ok) {
        ready = true;
        break;
      }
      await wait(200);
    }
    expect(ready).toBe(true);
    const call = (credential: string) =>
      fetch(`${origin}/api/agents/scheduler`, {
        headers: { authorization: `Bearer ${credential}` },
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
    expect((await call(randomUUID())).status).toBe(401);
    const direct = (credential: string) =>
      fetch(`${origin}/api/agents/scheduler`, {
        method: "POST",
        headers: { "x-scheduler-token": credential },
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
    expect((await direct(token)).status).toBe(401);
    for (const pass of [1, 2, 3]) {
      if (pass === 2) {
        await db`UPDATE "AgentApproval" SET status='approved',"decidedAt"=now(),"decidedBy"='fixture-owner'
          WHERE "organizationId"=${org} AND "taskId"=${read} AND status='pending'`;
      }
      const response = await (pass === 2 ? direct(directToken) : call(token));
      expect(response.status).toBe(200);
      const { result } = await response.json();
      expect(result).toMatchObject({
        ran: true,
        reclaimed: pass === 1 ? 2 : 0,
        attempted: pass === 2 ? 1 : 0,
        succeeded: pass === 2 ? 1 : 0,
        failed: 0,
      });
      if (pass === 2) {
        expect(result.outcomes[0]).toMatchObject({
          taskId: read,
          status: "completed",
        });
      }
      const [media] = await db`SELECT status FROM "AgentTask" WHERE id=${paid}`;
      expect(media.status).toBe("failed");
      expect(await credits.spendCredits(debit)).toMatchObject({
        ok: true,
        duplicate: true,
        balance: 90,
      });
      expect(await credits.creditBalance(org)).toBe(90);
    }
    const attempts =
      await db`SELECT "taskId",attempt,status FROM "AgentExecution" WHERE "organizationId"=${org}`;
    expect(attempts.map((a) => [a.taskId, a.attempt, a.status])).toEqual(
      expect.arrayContaining([
        [read, 1, "timed_out"],
        [read, 2, "succeeded"],
        [paid, 1, "timed_out"],
      ])
    );
    expect(attempts.length).toBe(3);
    const debits =
      await db`SELECT credits FROM "CreditLedger" WHERE "organizationId"=${org} AND kind='spend'`;
    expect(debits.map((d) => Number(d.credits))).toEqual([-10]);
    console.info(
      "Queue HTTP preview passed: three authenticated passes, one approved recovery, one synthetic debit, balance 90/100"
    );
  } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      const exited = once(server, "exit");
      server.kill("SIGTERM");
      await Promise.race([exited, wait(2000)]);
      if (server.exitCode === null && server.signalCode === null) {
        server.kill("SIGKILL");
      }
    }
    await db.end({ timeout: 3 });
  }
});
