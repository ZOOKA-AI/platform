import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  accountBookingSchema,
  createAccountRecordTools,
  queryAccountRecordSchema,
} from "@/lib/ai/tools/account-records";
import { type TenantRunner, withTenantScope } from "@/lib/db/tenant";
import { closeTenantClient, tenantRunner } from "@/lib/db/tenant-client";
import { requireTestValue } from "@/tests/helpers/require-test-value";

vi.mock("server-only", () => ({}));

const org = randomUUID();
const user = randomUUID();
interface Actor {
  routeScope: "/" | "/orphansservice";
  organizationId: string;
  userId: string;
}
const alice: Actor = { routeScope: "/", organizationId: org, userId: user };
const orphans: Actor = { ...alice, routeScope: "/orphansservice" };
const bob: Actor = { ...alice, userId: randomUUID() };
const otherWorkspace: Actor = { ...alice, organizationId: randomUUID() };
const adminAddress = process.env.ZOOKA_TEST_PG_ADMIN;
const runtimeAddress = process.env.ZOOKA_TEST_PG_RUNTIME;
const database = `account_records_${randomUUID().replaceAll("-", "")}`;
const options = { max: 1, onnotice: () => undefined };
let root: postgres.Sql;
let admin: postgres.Sql;
let runner: TenantRunner;

const call = (toolCallId = randomUUID()) => ({ toolCallId, messages: [] });

it("accepts only the account record catalogue and supported filters", () => {
  expect(
    queryAccountRecordSchema.safeParse({ table: "invoices", limit: 1 }).success
  ).toBe(true);
  for (const input of [
    { table: "User" },
    { table: "invoices", routeScope: "/orphansservice" },
    { table: "invoices", userId: bob.userId },
    { table: "invoices", columns: ["*"] },
    { table: "invoices", limit: 0 },
  ]) {
    expect(queryAccountRecordSchema.safeParse(input).success).toBe(false);
  }
  expect(
    accountBookingSchema.safeParse({ operation: "create", userId: bob.userId })
      .success
  ).toBe(false);
});

async function provision(actor = alice, offsetsMinutes = [0, 60, 120]) {
  const serviceId = randomUUID();
  const serviceName = "جلسة استشارة";
  await admin`INSERT INTO "WorkspaceAccountService" ("routeScope", "organizationId", "userId", id, name)
    VALUES (${actor.routeScope}, ${actor.organizationId}, ${actor.userId}, ${serviceId}, ${serviceName})`;
  const tomorrow = (Math.ceil(Date.now() / 60_000) + 1440) * 60_000;
  const slots = offsetsMinutes.map((offset) => ({
    serviceId,
    serviceName,
    slotId: randomUUID(),
    startsAt: new Date(tomorrow + offset * 60_000).toISOString(),
    endsAt: new Date(tomorrow + (offset + 30) * 60_000).toISOString(),
  }));
  for (const slot of slots) {
    await admin`INSERT INTO "WorkspaceAccountSlot" ("routeScope","organizationId","userId",id,"serviceId","startsAt","endsAt")
      VALUES (${actor.routeScope},${actor.organizationId},${actor.userId},${slot.slotId},${serviceId},${slot.startsAt},${slot.endsAt})`;
  }
  return slots;
}

type QueryInput = ReturnType<typeof queryAccountRecordSchema.parse>;
type BookingInput = ReturnType<typeof accountBookingSchema.parse>;

function query(
  input: Omit<QueryInput, "limit"> & { limit?: number },
  actor = alice
) {
  return requireTestValue(
    createAccountRecordTools(actor, {
      generalRunner: runner,
      orphansRunner: runner,
    }).query_supabase_records.execute
  )(queryAccountRecordSchema.parse(input), call());
}

function book(input: BookingInput, key = randomUUID(), actor = alice) {
  return requireTestValue(
    createAccountRecordTools(actor, {
      generalRunner: runner,
      orphansRunner: runner,
    }).create_or_update_booking.execute
  )(input, call(key));
}

describe.skipIf(!adminAddress || !runtimeAddress)(
  "account tools on restricted PostgreSQL",
  () => {
    beforeAll(async () => {
      const adminUrl = new URL(requireTestValue(adminAddress));
      const runtimeUrl = new URL(requireTestValue(runtimeAddress));
      for (const url of [adminUrl, runtimeUrl]) {
        if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
          throw new Error(
            "Account record tests require a disposable local PostgreSQL instance"
          );
        }
      }
      root = postgres(adminUrl.toString(), options);
      await root.unsafe(`CREATE DATABASE ${database}`);
      adminUrl.pathname = runtimeUrl.pathname = `/${database}`;
      admin = postgres(adminUrl.toString(), options);
      await admin.unsafe(`CREATE TABLE "OrganizationMember" (
      "organizationId" uuid NOT NULL, "userId" uuid NOT NULL, PRIMARY KEY ("organizationId","userId")
    );
    GRANT USAGE ON SCHEMA public TO zooka_runtime;
    GRANT SELECT ON "OrganizationMember" TO zooka_runtime;`);
      for (const member of [alice, bob, otherWorkspace]) {
        await admin`INSERT INTO "OrganizationMember" VALUES (${member.organizationId},${member.userId})`;
      }
      const migration = await readFile(
        "lib/db/migrations/pending/0086_workspace_account_records.sql",
        "utf8"
      );
      await admin.unsafe(migration);
      await admin.unsafe(migration);
      vi.stubEnv("DATABASE_URL", "postgres://blocked@127.0.0.1:1/unavailable");
      vi.stubEnv("POSTGRES_URL", "");
      vi.stubEnv("DATABASE_URL_TENANT", runtimeUrl.toString());
      vi.stubEnv("TENANT_RLS_ENABLED", "on");
      vi.stubEnv("VERCEL_ENV", "development");
      runner = tenantRunner();
    });

    beforeEach(async () => {
      await admin.unsafe(
        'TRUNCATE "WorkspaceAccountBookingReceipt", "WorkspaceAccountCommercialRecord", "WorkspaceAccountService" CASCADE'
      );
    });

    afterAll(async () => {
      await closeTenantClient();
      await admin?.end();
      if (root) {
        await root.unsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
        await root.end();
      }
      vi.unstubAllEnvs();
    });

    it("projects commercial rows by member, workspace, kind, status and page limit", async () => {
      const invoiceId = randomUUID();
      for (const [actor, kind, reference, status, id] of [
        [alice, "invoices", "INV-A1", "paid", invoiceId],
        [alice, "invoices", "INV-A2", "open", randomUUID()],
        [alice, "orders", "ORD-A", "pending", randomUUID()],
        [bob, "invoices", "INV-B", "paid", randomUUID()],
        [otherWorkspace, "invoices", "INV-OTHER", "paid", randomUUID()],
      ] as const) {
        await admin`INSERT INTO "WorkspaceAccountCommercialRecord"
        ("routeScope","organizationId","userId",kind,id,reference,status,"amountMinor",currency)
        VALUES (${actor.routeScope},${actor.organizationId},${actor.userId},${kind},${id},${reference},${status},1299,'AED')`;
      }
      expect(await query({ table: "invoices", limit: 1 })).toMatchObject({
        ok: true,
        hasMore: true,
      });
      const paidInvoice = {
        id: invoiceId,
        reference: "INV-A1",
        status: "paid",
        amountMinor: 1299,
        currency: "AED",
        createdAt: expect.any(String),
      };
      const wireResponse = JSON.parse(
        JSON.stringify(await query({ table: "invoices", status: "paid" }))
      );
      expect(wireResponse).toEqual({
        ok: true,
        table: "invoices",
        hasMore: false,
        records: [paidInvoice],
      });
      expect(
        await query({ table: "invoices", id: invoiceId }, bob)
      ).toMatchObject({ ok: true, records: [] });
      expect(await query({ table: "orders" })).toMatchObject({
        ok: true,
        records: [{ reference: "ORD-A" }],
      });

      // Exercise the database policy independently of the application's WHERE clause.
      const direct = await withTenantScope(runner, alice, async (tx) => {
        await tx.query("SELECT set_config('app.route_scope', $1, true)", [
          alice.routeScope,
        ]);
        return tx.query<{ reference: string }>(
          'SELECT reference FROM "WorkspaceAccountCommercialRecord" ORDER BY reference'
        );
      });
      expect(direct.rows.map((row) => row.reference)).toEqual([
        "INV-A1",
        "INV-A2",
        "ORD-A",
      ]);
    });

    it("offers bounded future slots and reserves the exact quote returned by the service catalogue", async () => {
      const slots = await provision(
        alice,
        [-2920, 0, 60, 120, 180, 240, 300, 360, 420, 480, 540]
      );
      const closed = slots[1];
      await admin`UPDATE "WorkspaceAccountSlot" SET available = false WHERE id = ${closed.slotId}`;
      const catalogue = await query({ table: "services", status: "active" });
      expect(catalogue).toMatchObject({
        ok: true,
        records: [{ id: closed.serviceId, status: "active" }],
      });
      const [{ id, name, availableSlots }] = JSON.parse(
        JSON.stringify(catalogue)
      ).records as {
        id: string;
        name: string;
        availableSlots: { id: string; startsAt: string; endsAt: string }[];
      }[];
      expect(availableSlots.map((slot) => slot.id)).toEqual(
        slots.slice(2, 10).map((slot) => slot.slotId)
      );
      const quote = availableSlots[0];
      expect(
        await book({
          operation: "create",
          serviceId: id,
          serviceName: name,
          slotId: quote.id,
          startsAt: quote.startsAt,
          endsAt: quote.endsAt,
        })
      ).toMatchObject({ ok: true, booking: { slotId: quote.id } });
      expect(
        await query({ table: "services" }, { ...alice, userId: randomUUID() })
      ).toMatchObject({ ok: false, error: "account_not_available" });
    });

    it("enforces row identity on writes and refuses catalogue changes from the runtime role", async () => {
      const [foreignSlot] = await provision(bob);
      const insertOthersBooking = () =>
        withTenantScope(runner, alice, async (tx) => {
          await tx.query("SELECT set_config('app.route_scope', $1, true)", [
            alice.routeScope,
          ]);
          return tx.query(
            'INSERT INTO "WorkspaceAccountBooking" ("routeScope", "organizationId", "userId", "slotId") VALUES ($1, $2, $3, $4)',
            [bob.routeScope, bob.organizationId, bob.userId, foreignSlot.slotId]
          );
        });
      const editCatalogue = () =>
        withTenantScope(runner, bob, (tx) =>
          tx.query(
            'UPDATE "WorkspaceAccountSlot" SET available = false WHERE id = $1',
            [foreignSlot.slotId]
          )
        );
      await expect(insertOthersBooking()).rejects.toMatchObject({
        code: "42501",
      });
      await expect(editCatalogue()).rejects.toMatchObject({ code: "42501" });
      expect(await admin`SELECT * FROM "WorkspaceAccountBooking"`).toHaveLength(
        0
      );
      expect(
        await admin`SELECT available FROM "WorkspaceAccountSlot" WHERE id = ${foreignSlot.slotId}`
      ).toEqual([{ available: true }]);
    });

    it("requires approval, replays a concurrent retry and rejects a changed payload for that key", async () => {
      const [first, second] = await provision();
      expect(
        createAccountRecordTools(alice, { generalRunner: runner })
          .create_or_update_booking.needsApproval
      ).toBe(true);
      const key = randomUUID();
      const input = { ...first, operation: "create" as const };
      const results = await Promise.all([book(input, key), book(input, key)]);
      expect(results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            ok: true,
            replayed: false,
            booking: expect.objectContaining({
              slotId: first.slotId,
              status: "confirmed",
            }),
          }),
          expect.objectContaining({
            ok: true,
            replayed: true,
            booking: expect.objectContaining({
              slotId: first.slotId,
              status: "confirmed",
            }),
          }),
        ])
      );
      expect(await book({ ...second, operation: "create" }, key)).toMatchObject(
        { ok: false, error: "idempotency_conflict" }
      );
      expect(await admin`SELECT * FROM "WorkspaceAccountBooking"`).toHaveLength(
        1
      );
      expect(
        await admin`SELECT * FROM "WorkspaceAccountBookingReceipt"`
      ).toHaveLength(1);
      expect(await query({ table: "bookings" }, bob)).toMatchObject({
        ok: true,
        records: [],
      });
      expect(await query({ table: "bookings" }, otherWorkspace)).toMatchObject({
        ok: true,
        records: [],
      });
    });

    it.each([
      ["identical", 0],
      ["overlapping", 15],
    ] as const)(
      "confirms at most one of two competing %s slots and leaves other accounts independent",
      async (_, offset) => {
        const [first, adjacent] = await provision(
          alice,
          offset ? [0, offset] : [0]
        );
        const target = adjacent ?? first;
        const results = await Promise.all([
          book({ ...first, operation: "create" }),
          book({ ...target, operation: "create" }),
        ]);
        expect(results).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ ok: true }),
            expect.objectContaining({ ok: false, error: "slot_unavailable" }),
          ])
        );
        expect(await query({ table: "services" })).toMatchObject({
          ok: true,
          records: [{ id: first.serviceId, availableSlots: [] }],
        });
        const [independent] = await provision(bob, [0]);
        expect(
          await book({ ...independent, operation: "create" }, randomUUID(), bob)
        ).toMatchObject({ ok: true });
      }
    );

    it("rejects stale quotes, cross-account changes, and stale moves without mutating the confirmed booking", async () => {
      const [first, second, third] = await provision();
      expect(
        await book({ ...first, operation: "create", serviceName: "stale" })
      ).toMatchObject({ ok: false });
      expect(
        await book({ ...first, operation: "create", endsAt: second.endsAt })
      ).toMatchObject({ ok: false });
      expect(
        await book({ ...first, operation: "create" }, randomUUID(), bob)
      ).toMatchObject({ ok: false });
      expect(await admin`SELECT * FROM "WorkspaceAccountBooking"`).toHaveLength(
        0
      );
      expect(await book({ ...first, operation: "create" })).toMatchObject({
        ok: true,
      });
      const [{ id: bookingId }] =
        await admin`SELECT id FROM "WorkspaceAccountBooking"`;
      const key = randomUUID();
      const move = {
        ...second,
        operation: "update" as const,
        bookingId,
        previousSlotId: first.slotId,
      };
      expect(await book(move, key)).toMatchObject({
        ok: true,
        replayed: false,
        booking: { id: bookingId, slotId: second.slotId },
      });
      expect(await book(move, key)).toMatchObject({
        ok: true,
        replayed: true,
        booking: { id: bookingId, slotId: second.slotId },
      });
      expect(await book({ ...move, ...third })).toMatchObject({
        ok: false,
        error: "booking_changed",
      });
      expect(
        await book(
          { ...move, ...third, previousSlotId: second.slotId },
          randomUUID(),
          bob
        )
      ).toMatchObject({ ok: false });
      expect(
        await admin`SELECT id,"slotId" FROM "WorkspaceAccountBooking"`
      ).toEqual([{ id: bookingId, slotId: second.slotId }]);
      expect(await book({ ...first, operation: "create" })).toMatchObject({
        ok: true,
      });
    });

    it("rolls back the booking if saving its replay receipt fails", async () => {
      const [slot] = await provision();
      const key = randomUUID();
      const input = { ...slot, operation: "create" as const };
      await admin.unsafe(
        'ALTER TABLE "WorkspaceAccountBookingReceipt" ADD CONSTRAINT fixture_receipt_failure CHECK (false)'
      );
      try {
        expect(await book(input, key)).toMatchObject({
          ok: false,
          error: "account_records_unavailable",
        });
        expect(
          await admin`SELECT * FROM "WorkspaceAccountBooking"`
        ).toHaveLength(0);
      } finally {
        await admin.unsafe(
          'ALTER TABLE "WorkspaceAccountBookingReceipt" DROP CONSTRAINT fixture_receipt_failure'
        );
      }
      expect(await book(input, key)).toMatchObject({
        ok: true,
        replayed: false,
      });
    });

    it("refuses to roll back populated tables and can roll back and reinstall an empty schema", async () => {
      const up = await readFile(
        "lib/db/migrations/pending/0086_workspace_account_records.sql",
        "utf8"
      );
      const down = await readFile(
        "lib/db/migrations/pending/0086_workspace_account_records.down.sql",
        "utf8"
      );
      const [slot] = await provision();
      expect(await book({ ...slot, operation: "create" })).toMatchObject({
        ok: true,
      });
      await expect(admin.unsafe(down)).rejects.toThrow("rollback refused");
      await admin.unsafe("ROLLBACK");
      expect(await query({ table: "bookings" })).toMatchObject({
        ok: true,
        records: [{ slotId: slot.slotId }],
      });
      await admin.unsafe(
        'TRUNCATE "WorkspaceAccountBookingReceipt", "WorkspaceAccountService" CASCADE'
      );
      await admin.unsafe(down);
      const relations = [
        "WorkspaceAccountService",
        "WorkspaceAccountSlot",
        "WorkspaceAccountBooking",
        "WorkspaceAccountBookingReceipt",
        "WorkspaceAccountCommercialRecord",
      ];
      for (const relation of relations) {
        const [row] =
          await admin`SELECT to_regclass(${`public."${relation}"`}) AS relation`;
        expect(row.relation).toBeNull();
      }
      await admin.unsafe(up);
      expect(await query({ table: "services" })).toMatchObject({
        ok: true,
        records: [],
      });
      expect(await query({ table: "bookings" })).toMatchObject({
        ok: true,
        records: [],
      });
      expect(await query({ table: "orders" })).toMatchObject({
        ok: true,
        records: [],
      });
    });

    it("refuses the Orphansservice route without its own runner before consulting the general database", async () => {
      const generalCalls = vi.fn();
      const general: TenantRunner = {
        transaction: (work) => {
          generalCalls();
          return runner.transaction(work);
        },
      };
      const tools = createAccountRecordTools(orphans, {
        generalRunner: general,
      });
      const [slot] = await provision();
      expect(
        await requireTestValue(tools.query_supabase_records.execute)(
          { table: "services", limit: 10 },
          call()
        )
      ).toEqual({ ok: false, error: "account_records_unavailable" });
      expect(
        await requireTestValue(tools.create_or_update_booking.execute)(
          { ...slot, operation: "create" },
          call()
        )
      ).toEqual({ ok: false, error: "account_records_unavailable" });
      const dedicatedCalls = vi.fn();
      const dedicated: TenantRunner = {
        transaction: (work) => {
          dedicatedCalls();
          return runner.transaction(work);
        },
      };
      const configured = createAccountRecordTools(orphans, {
        generalRunner: general,
        orphansRunner: dedicated,
      });
      expect(
        await requireTestValue(configured.query_supabase_records.execute)(
          { table: "services", limit: 10 },
          call()
        )
      ).toMatchObject({ ok: true, records: [] });
      expect(dedicatedCalls).toHaveBeenCalledTimes(1);
      const unavailable: TenantRunner = {
        async transaction() {
          throw new Error("offline");
        },
      };
      const offline = createAccountRecordTools(orphans, {
        generalRunner: general,
        orphansRunner: unavailable,
      });
      expect(
        await requireTestValue(offline.query_supabase_records.execute)(
          { table: "services", limit: 10 },
          call()
        )
      ).toEqual({ ok: false, error: "account_records_unavailable" });
      expect(generalCalls).not.toHaveBeenCalled();
      expect(
        await admin`SELECT id FROM "WorkspaceAccountBooking"`
      ).toHaveLength(0);
    });

    it("isolates identical users, workspace IDs, catalogue IDs and replay keys on both routes", async () => {
      const [slot, next] = await provision();
      const { serviceId, serviceName } = slot;
      await admin`INSERT INTO "WorkspaceAccountService" ("routeScope","organizationId","userId",id,name)
      VALUES (${orphans.routeScope},${org},${user},${serviceId},${serviceName})`;
      for (const item of [slot, next]) {
        await admin`INSERT INTO "WorkspaceAccountSlot" ("routeScope","organizationId","userId",id,"serviceId","startsAt","endsAt")
        VALUES (${orphans.routeScope},${org},${user},${item.slotId},${serviceId},${item.startsAt},${item.endsAt})`;
      }
      const id = randomUUID();
      for (const { routeScope } of [alice, orphans]) {
        await admin`INSERT INTO "WorkspaceAccountCommercialRecord"
        ("routeScope","organizationId","userId",kind,id,reference,status,"amountMinor",currency)
        VALUES (${routeScope},${org},${user},'invoices',${id},${routeScope},'paid',450,'AED')`;
      }
      for (const actor of [alice, orphans]) {
        expect(await query({ table: "invoices", id }, actor)).toMatchObject({
          records: [{ reference: actor.routeScope }],
        });
        const direct = await withTenantScope(runner, actor, async (tx) => {
          await tx.query("SELECT set_config('app.route_scope', $1, true)", [
            actor.routeScope,
          ]);
          return tx.query(
            'SELECT "routeScope" FROM "WorkspaceAccountCommercialRecord"'
          );
        });
        expect(direct.rows).toEqual([{ routeScope: actor.routeScope }]);
      }
      const noScope = await withTenantScope(runner, orphans, (tx) =>
        tx.query('SELECT id FROM "WorkspaceAccountCommercialRecord"')
      );
      expect(noScope.rows).toEqual([]);
      await expect(
        withTenantScope(runner, orphans, async (tx) => {
          await tx.query("SELECT set_config('app.route_scope', $1, true)", [
            orphans.routeScope,
          ]);
          return tx.query(
            'INSERT INTO "WorkspaceAccountBooking" ("routeScope","organizationId","userId","slotId") VALUES ($1,$2,$3,$4)',
            [alice.routeScope, org, user, slot.slotId]
          );
        })
      ).rejects.toMatchObject({ code: "42501" });

      const key = randomUUID();
      const input = { ...slot, operation: "create" as const };
      expect(await book(input, key, alice)).toMatchObject({
        ok: true,
        replayed: false,
      });
      const [publicBooking] =
        await admin`SELECT id FROM "WorkspaceAccountBooking" WHERE "routeScope" = '/'`;
      expect(
        await query({ table: "bookings", id: publicBooking.id }, orphans)
      ).toMatchObject({ records: [] });
      expect(
        await book(
          {
            ...next,
            operation: "update",
            bookingId: publicBooking.id,
            previousSlotId: slot.slotId,
          },
          randomUUID(),
          orphans
        )
      ).toEqual({ ok: false, error: "booking_not_found" });
      expect(await query({ table: "bookings" }, alice)).toMatchObject({
        records: [{ id: publicBooking.id, slotId: slot.slotId }],
      });
      expect(await book(input, key, orphans)).toMatchObject({
        ok: true,
        replayed: false,
      });
      const [privateBooking] =
        await admin`SELECT id FROM "WorkspaceAccountBooking" WHERE "routeScope" = '/orphansservice'`;
      expect(privateBooking.id).not.toBe(publicBooking.id);
      expect(await book(input, key, orphans)).toMatchObject({
        booking: { id: privateBooking.id },
        replayed: true,
      });
      expect(await book(input, key, alice)).toMatchObject({
        booking: { id: publicBooking.id },
        replayed: true,
      });

      // Imported booking identifiers may independently collide across route databases.
      await admin`UPDATE "WorkspaceAccountBooking" SET id = ${publicBooking.id}
      WHERE "routeScope" = ${orphans.routeScope} AND id = ${privateBooking.id}`;
      const move = {
        ...next,
        operation: "update" as const,
        bookingId: publicBooking.id,
        previousSlotId: slot.slotId,
      };
      expect(await book(move, randomUUID(), orphans)).toMatchObject({
        ok: true,
        booking: { id: publicBooking.id, slotId: next.slotId },
      });
      expect(
        await query({ table: "bookings", id: publicBooking.id }, alice)
      ).toMatchObject({
        records: [{ id: publicBooking.id, slotId: slot.slotId }],
      });
      expect(
        await query({ table: "bookings", id: publicBooking.id }, orphans)
      ).toMatchObject({
        records: [{ id: publicBooking.id, slotId: next.slotId }],
      });
    });

    it("fails closed when the record source is unavailable", async () => {
      await admin.unsafe(
        'ALTER TABLE "WorkspaceAccountCommercialRecord" RENAME TO "FixtureUnavailableRecord"'
      );
      try {
        expect(await query({ table: "orders" })).toMatchObject({
          ok: false,
          error: "account_records_unavailable",
        });
      } finally {
        await admin.unsafe(
          'ALTER TABLE "FixtureUnavailableRecord" RENAME TO "WorkspaceAccountCommercialRecord"'
        );
      }
    });
  }
);
