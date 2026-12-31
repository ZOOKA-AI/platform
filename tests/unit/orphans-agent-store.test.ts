import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ORPHANS_ACCOUNT_ISSUER } from "@/lib/ai/orphans/issuer";
import {
  orphansDatabaseOptions,
  resolveOrphansAgentStore,
} from "@/lib/db/orphans-agent";
import {
  type TenantRunner,
  type TenantTx,
  withTenantScope,
} from "@/lib/db/tenant";
import { requireTestValue } from "@/tests/helpers/require-test-value";

vi.mock("server-only", () => ({}));

const ref = "abcdefghijklmnopqrst";
const settings = {
  ORPHANS_SUPABASE_PROJECT_REF: ref,
  ORPHANS_DATABASE_URL: `postgres://zooka_runtime:test@db.${ref}.supabase.co:5432/postgres`,
};
it("pins the dedicated project, database role and verified TLS independently of the platform", () => {
  expect(orphansDatabaseOptions(settings)).toMatchObject({
    host: `db.${ref}.supabase.co`,
    username: "zooka_runtime",
    ssl: { rejectUnauthorized: true },
  });
  expect(
    orphansDatabaseOptions({
      ...settings,
      ORPHANS_DATABASE_URL: `postgres://zooka_runtime.${ref}:test@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=verify-full`,
    })
  ).toMatchObject({ port: 6543 });
  for (const env of [
    { ...settings, ORPHANS_DATABASE_URL: undefined },
    { ...settings, ORPHANS_SUPABASE_PROJECT_REF: undefined },
    {
      ...settings,
      ORPHANS_DATABASE_URL: settings.ORPHANS_DATABASE_URL.replace(
        "zooka_runtime",
        "postgres"
      ),
    },
    {
      ...settings,
      ORPHANS_DATABASE_URL: settings.ORPHANS_DATABASE_URL.replace(
        ref,
        "bylfizytgayoefuyliix"
      ),
    },
    {
      ...settings,
      ORPHANS_DATABASE_URL: `${settings.ORPHANS_DATABASE_URL}?host=localhost`,
    },
    {
      ...settings,
      ORPHANS_DATABASE_URL: `${settings.ORPHANS_DATABASE_URL}?sslmode=disable`,
    },
    { ...settings, SUPABASE_URL: `https://${ref}.supabase.co` },
    {
      ...settings,
      DATABASE_URL: `postgres://postgres.${ref}:other@aws-1-eu-west-1.pooler.supabase.com/postgres`,
    },
    {
      ORPHANS_SUPABASE_PROJECT_REF: "krzfrsaquvmwctsajhlm",
      ORPHANS_DATABASE_URL: settings.ORPHANS_DATABASE_URL.replace(
        ref,
        "krzfrsaquvmwctsajhlm"
      ),
    },
  ]) {
    expect(() => orphansDatabaseOptions(env)).toThrow(
      "orphans_store_unavailable"
    );
  }
});

it("enforces distinct dedicated project refs at both Vercel deployment targets", () => {
  const prod = "zyxwvutsrqponmlkjihg";
  const preview = {
    ...settings,
    VERCEL_ENV: "preview",
    ORPHANS_PREVIEW_PROJECT_REF: ref,
    ORPHANS_PRODUCTION_PROJECT_REF: prod,
  };
  expect(orphansDatabaseOptions(preview).host).toBe(`db.${ref}.supabase.co`);
  const production = {
    ...preview,
    VERCEL_ENV: "production",
    ORPHANS_DATABASE_URL: settings.ORPHANS_DATABASE_URL.replace(ref, prod),
    ORPHANS_SUPABASE_PROJECT_REF: prod,
  };
  expect(orphansDatabaseOptions(production).host).toBe(
    `db.${prod}.supabase.co`
  );
  for (const value of [
    { ...preview, VERCEL_ENV: "production" },
    { ...production, VERCEL_ENV: "preview" },
    { ...preview, ORPHANS_PREVIEW_PROJECT_REF: undefined },
    { ...production, ORPHANS_PRODUCTION_PROJECT_REF: undefined },
    { ...preview, ORPHANS_PRODUCTION_PROJECT_REF: ref },
    { ...preview, VERCEL_ENV: undefined, VERCEL: "1" },
    // Both service environments must remain dedicated, including the inactive target.
    { ...preview, SUPABASE_PROJECT_REF: prod },
    { ...production, SUPABASE_PROJECT_REF: ref },
  ]) {
    expect(() => orphansDatabaseOptions(value)).toThrow(
      "orphans_store_unavailable"
    );
  }
});

function asRunner(client: postgres.Sql): TenantRunner {
  return {
    transaction<T>(work: (tx: TenantTx) => Promise<T>) {
      return client.begin((sql) =>
        work({
          async query<R>(text: string, params: unknown[] = []) {
            return {
              rows: (await sql.unsafe(
                text,
                params as never[]
              )) as unknown as R[],
            };
          },
        })
      ) as Promise<T>;
    },
  };
}

// Expand psql relative includes so the integration test runs the real install.
async function provisionSQL(file: string): Promise<string> {
  const lines = (await readFile(file, "utf8")).split("\n");
  return (
    await Promise.all(
      lines.map((line) =>
        line.startsWith("\\ir ")
          ? provisionSQL(resolve(dirname(file), line.slice(4)))
          : line.startsWith("\\set ")
            ? ""
            : line
      )
    )
  ).join("\n");
}

const adminAddress = process.env.ZOOKA_TEST_PG_ADMIN;
const runtimeAddress = process.env.ZOOKA_TEST_PG_RUNTIME;
describe.skipIf(!adminAddress || !runtimeAddress)(
  "dedicated Orphansservice storage on restricted PostgreSQL",
  () => {
    const database = `orphan_store_${randomUUID().replaceAll("-", "")}`;
    const user = randomUUID(),
      other = randomUUID(),
      organization = randomUUID();
    const subject = "abc1234567890abc12345678";
    let root: postgres.Sql,
      admin: postgres.Sql,
      client: postgres.Sql,
      runner: TenantRunner;
    let first: Awaited<ReturnType<typeof resolveOrphansAgentStore>>,
      second: typeof first;
    beforeAll(async () => {
      const a = new URL(requireTestValue(adminAddress)),
        r = new URL(requireTestValue(runtimeAddress));
      for (const url of [a, r]) {
        if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
          throw new Error("Disposable local PostgreSQL required");
        }
      }
      const opts = { onnotice: () => undefined, connect_timeout: 5 };
      root = postgres(a.toString(), opts);
      await root.unsafe(`CREATE DATABASE ${database}`);
      a.pathname = r.pathname = `/${database}`;
      admin = postgres(a.toString(), { ...opts, max: 1 });
      client = postgres(r.toString(), opts);
      runner = asRunner(client);
      await admin.unsafe(
        "CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY)"
      );
      const provision = await provisionSQL(
        "scripts/orphansservice/provision.sql"
      );
      await admin.unsafe(provision);
      // Rehearse upgrade from the older bootstrap as well as full idempotency.
      await admin.unsafe(
        'ALTER TABLE public."OrphansAgentApproval" DROP COLUMN settled'
      );
      await admin.unsafe(provision);
      await admin.unsafe(provision);
      await admin`INSERT INTO auth.users VALUES (${user}),(${other})`;
      await admin`INSERT INTO "OrganizationMember" ("organizationId","userId",issuer,subject) VALUES
      (${organization},${user},${ORPHANS_ACCOUNT_ISSUER},${subject}),(${organization},${other},${ORPHANS_ACCOUNT_ISSUER},${other})`;
      first = await resolveOrphansAgentStore(subject, runner);
      second = await resolveOrphansAgentStore(other, runner);
    });
    afterAll(async () => {
      await Promise.all([admin?.end(), client?.end()]);
      if (root) {
        await root.unsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
        await root.end();
      }
    });
    it("requires independently enrolled membership and an unprivileged authenticated runtime", async () => {
      await expect(
        resolveOrphansAgentStore(randomUUID(), runner)
      ).rejects.toThrow("orphans_store_unavailable");
      await expect(
        resolveOrphansAgentStore(subject, asRunner(admin))
      ).rejects.toThrow("orphans_store_unavailable");
      await expect(
        client`INSERT INTO "OrganizationMember" ("organizationId","userId") VALUES (${randomUUID()},${randomUUID()})`
      ).rejects.toThrow();
      await expect(
        admin`INSERT INTO "WorkspaceAccountService" ("routeScope","organizationId","userId",name) VALUES ('/',${organization},${user},'foreign')`
      ).rejects.toThrow();
    });
    it("reopens an owned session, persists complete events, and isolates another user in the same organization", async () => {
      const session = randomUUID();
      await first.start(session);
      await first.start(session);
      await first.append(session, { type: "message", text: "مرحبا" });
      const anotherProcess = await resolveOrphansAgentStore(subject, runner);
      expect(await anotherProcess.history(session)).toEqual([
        { type: "message", text: "مرحبا" },
      ]);
      expect(await second.history(session)).toEqual([]);
      await expect(second.start(session)).rejects.toThrow();
      await expect(
        second.append(session, { type: "message", text: "wrong" })
      ).rejects.toThrow();
      expect(await first.history(session)).toHaveLength(1);
    });
    it("maps a verified 24-character subject independently in each issuer and enforces route-scoped memory views", async () => {
      const anotherIssuer = "zekr-base44:another-app";
      const separate = randomUUID(),
        session = randomUUID();
      await admin`INSERT INTO "OrganizationMember" ("organizationId","userId",issuer,subject) VALUES
      (${organization},${separate},${anotherIssuer},${subject})`;
      const otherApp = await resolveOrphansAgentStore(
        subject,
        runner,
        anotherIssuer
      );
      expect(first.userId).toBe(user);
      expect(otherApp.userId).toBe(separate);
      await first.start(session);
      await first.append(session, { type: "message", text: "issuer-bound" });
      expect(await otherApp.history(session)).toEqual([]);
      for (const view of ["chat_sessions", "chat_messages"]) {
        const visible = (store: typeof first) =>
          withTenantScope(store.runner, store, (tx) =>
            tx.query(
              "SELECT route_scope FROM public." +
                view +
                " WHERE " +
                (view === "chat_sessions" ? "id" : "session_id") +
                " = $1",
              [session]
            )
          );
        expect((await visible(first)).rows).toEqual([
          { route_scope: "/orphansservice" },
        ]);
        expect((await visible(otherApp)).rows).toEqual([]);
      }
    });
    it("bounds recent complete history and rejects oversized records", async () => {
      const session = randomUUID();
      await first.start(session);
      for (let n = 0; n < 50; n++) {
        await first.append(session, { type: "message", n });
      }
      expect((await first.history(session)).map((item) => item.n)).toEqual(
        Array.from({ length: 48 }, (_, k) => k + 2)
      );
      const record = "ن".repeat(124_000);
      for (let n = 0; n < 5; n++) {
        await first.append(session, { type: "source", record, n });
      }
      const history = await first.history(session);
      expect(history).toEqual(
        [1, 2, 3, 4].map((n) => ({ type: "source", record, n }))
      );
      await expect(async () =>
        first.append(session, { type: "source", record: "x".repeat(524_288) })
      ).rejects.toThrow("orphans_event_too_large");
      await expect(async () =>
        first.append(session, { type: "message", text: "x".repeat(32_768) })
      ).rejects.toThrow("orphans_event_too_large");
    });
    it("consumes a durable proposal once within its owning session, including concurrent approval and denial", async () => {
      const session = randomUUID(),
        wrongSession = randomUUID(),
        input = { slotId: randomUUID() };
      await first.start(session);
      await first.start(wrongSession);
      const id = await first.propose(
        session,
        "book",
        input,
        "Confirm",
        "Book the slot"
      );
      expect(await second.decide(session, id, true)).toBeNull();
      expect(await first.decide(wrongSession, id, true)).toBeNull();
      const decisions = await Promise.all([
        first.decide(session, id, true),
        first.decide(session, id, true),
      ]);
      expect(decisions).toEqual(
        expect.arrayContaining([null, { tool: "book", input }])
      );
      expect(await first.decide(session, id, false)).toBeNull();
      const denied = await first.propose(
        session,
        "book",
        input,
        "Confirm",
        "Book the slot"
      );
      expect(await first.decide(session, denied, false)).toBeNull();
      expect(await first.decide(session, denied, true)).toBeNull();
    });
    it("persists the proposal card, decision, and single terminal outcome transactionally", async () => {
      const session = randomUUID(),
        foreign = randomUUID(),
        details = [{ label: "الموعد", value: "غداً" }];
      await first.start(session);
      await second.start(foreign);
      const id = await first.propose(
        session,
        "reserve_slot",
        { slot: "A" },
        "اعتمد الموعد",
        "احجز الفترة",
        details
      );
      expect(await first.history(session)).toEqual([
        {
          type: "approval",
          approvalId: id,
          title: "اعتمد الموعد",
          description: "احجز الفترة",
          details,
        },
      ]);
      expect(
        await first.settleApproval(session, id, {
          type: "result",
          text: "before approval",
        })
      ).toBe(false);
      await admin.unsafe(
        `ALTER TABLE "OrphansAgentEvent" ADD CONSTRAINT fixture_fail_decision CHECK (event->>'type' <> 'decided') NOT VALID`
      );
      try {
        await expect(first.decide(session, id, true)).rejects.toThrow();
      } finally {
        await admin.unsafe(
          'ALTER TABLE "OrphansAgentEvent" DROP CONSTRAINT fixture_fail_decision'
        );
      }
      expect(await first.history(session)).toMatchObject([
        { type: "approval", approvalId: id },
      ]);
      expect(await first.decide(session, id, true)).toEqual({
        tool: "reserve_slot",
        input: { slot: "A" },
      });
      expect(await first.decide(session, id, true)).toBeNull();
      const pending = await first.history(session);
      expect(pending).toMatchObject([
        { type: "decided", approvalId: id, approved: true },
        { type: "execution_unconfirmed", approvalId: id },
      ]);
      expect(await second.settleApproval(session, id, { type: "error" })).toBe(
        false
      );
      await expect(
        first.settleApproval(session, id, {
          type: "error",
          text: "x".repeat(32_768),
        })
      ).rejects.toThrow("orphans_event_too_large");
      const result = { type: "result", value: "done" };
      expect(
        (
          await Promise.all([
            first.settleApproval(session, id, result),
            first.settleApproval(session, id, result),
          ])
        ).sort()
      ).toEqual([false, true]);
      expect(await first.history(session)).toEqual([
        { type: "decided", approvalId: id, approved: true },
        { ...result, approvalId: id },
      ]);
      const denied = await first.propose(
        session,
        "reserve_slot",
        {},
        "اعتمد",
        "وصف"
      );
      await first.decide(session, denied, false);
      expect(
        await first.settleApproval(session, denied, { type: "result" })
      ).toBe(false);
      expect((await first.history(session)).at(-1)).toEqual({
        type: "decided",
        approvalId: denied,
        approved: false,
      });
    });
    it("persists a complete supported workflow message for approval", async () => {
      const session = randomUUID();
      const message = "ن".repeat(2048);
      await first.start(session);
      const id = await first.propose(
        session,
        "trigger_n8n_workflow",
        { payload: { message } },
        "Confirm",
        "Send",
        [{ label: "Message", value: message }]
      );
      expect(await first.history(session)).toContainEqual(
        expect.objectContaining({
          approvalId: id,
          details: [{ label: "Message", value: message }],
        })
      );
      expect(() =>
        first.propose(session, "trigger_n8n_workflow", {}, "Confirm", "Send", [
          { label: "Message", value: "x".repeat(2049) },
        ])
      ).toThrow("orphans_store_unavailable");
    });
    it("refuses use of existing scoped sessions when membership is revoked", async () => {
      const revoked = randomUUID(),
        session = randomUUID();
      await admin`INSERT INTO auth.users VALUES (${revoked})`;
      await admin`INSERT INTO "OrganizationMember" ("organizationId","userId",issuer,subject) VALUES (${organization},${revoked},${ORPHANS_ACCOUNT_ISSUER},${revoked})`;
      const store = await resolveOrphansAgentStore(revoked, runner);
      await store.start(session);
      await store.append(session, { type: "message", text: "test" });
      await admin`DELETE FROM "OrganizationMember" WHERE "userId"=${revoked}`;
      expect(await store.history(session)).toEqual([]);
      await expect(store.start(session)).rejects.toThrow();
      await expect(resolveOrphansAgentStore(revoked, runner)).rejects.toThrow();
    });
  }
);
