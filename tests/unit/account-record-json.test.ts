import { expect, it, vi } from "vitest";
import { z } from "zod";
import { createAccountRecordTools } from "@/lib/ai/tools/account-records";
import type { TenantRunner, TenantTx } from "@/lib/db/tenant";

vi.mock("server-only", () => ({}));
const account = {
  routeScope: "/orphansservice" as const,
  organizationId: "11111111-1111-4111-8111-111111111111",
  userId: "22222222-2222-4222-8222-222222222222",
};

it.each(["bookings", "orders", "invoices"] as const)(
  "returns JSON-valid %s before tool-state validation, not just after HTTP serialization",
  async (table) => {
    const date = new Date("2030-01-02T12:00:00.000Z");
    const record =
      table === "bookings"
        ? { id: "fixture", startsAt: date, endsAt: date, status: "confirmed" }
        : {
            id: "fixture",
            createdAt: date,
            amountMinor: 1200,
            currency: "AED",
          };
    const tx: TenantTx = {
      async query<T>(statement: string) {
        const rows = statement.includes("current_setting")
          ? [{ current: account.organizationId }]
          : statement.includes("pg_roles")
            ? [{ rolsuper: false, rolbypassrls: false }]
            : statement.includes('"OrganizationMember"')
              ? [{ member: true }]
              : statement.startsWith("SELECT") &&
                  !statement.includes("set_config")
                ? [record]
                : [];
        return { rows: rows as T[] };
      },
    };
    const runner: TenantRunner = { transaction: (work) => work(tx) };
    const tools = createAccountRecordTools(account, { orphansRunner: runner });
    const execute = tools.query_supabase_records.execute;
    if (!execute) {
      throw new Error("Missing account query tool");
    }
    const result = await execute(
      { table, limit: 10 },
      { toolCallId: "fixture", messages: [] }
    );
    expect(result).toMatchObject({ ok: true, table });
    expect(z.json().safeParse(result).success).toBe(true);
    expect(result).toMatchObject({
      records: [
        table === "bookings"
          ? { startsAt: date.toISOString(), endsAt: date.toISOString() }
          : { createdAt: date.toISOString() },
      ],
    });
    expect(record[table === "bookings" ? "startsAt" : "createdAt"]).toBe(date);
  }
);
