import "server-only";

import { createHash } from "node:crypto";
import { tool } from "ai";
import { z } from "zod";
import {
  isUuid,
  type TenantRunner,
  type TenantTx,
  tenantScopeEnabled,
  withTenantScope,
} from "@/lib/db/tenant";
import { tenantRunner } from "@/lib/db/tenant-client";

interface AccountContext {
  routeScope: "/" | "/orphansservice";
  organizationId: string;
  userId: string;
}

export const queryAccountRecordSchema = z
  .object({
    table: z.enum(["bookings", "orders", "invoices", "services"]),
    id: z.string().uuid().optional(),
    status: z.string().trim().min(1).max(40).optional(),
    limit: z.number().int().min(1).max(25).default(10),
  })
  .strict();

const slotQuote = {
  serviceId: z.string().uuid(),
  serviceName: z.string().min(1).max(160),
  slotId: z.string().uuid(),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
};

// An update describes both the intended destination and the last observed slot.
// A late approval must not silently move a booking that has since been changed.
export const accountBookingSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("create"), ...slotQuote }).strict(),
  z
    .object({
      operation: z.literal("update"),
      ...slotQuote,
      bookingId: z.string().uuid(),
      previousSlotId: z.string().uuid(),
    })
    .strict(),
]);

type QueryInput = z.infer<typeof queryAccountRecordSchema>;
type BookingInput = z.infer<typeof accountBookingSchema>;
interface Booking {
  id: string;
  serviceId: string;
  serviceName: string;
  slotId: string;
  startsAt: string;
  endsAt: string;
  status: "confirmed";
}
const failure = (error: string) => ({ ok: false as const, error });

const slotJoin = `JOIN public."WorkspaceAccountSlot" sl
  ON (sl."routeScope", sl."organizationId", sl."userId", sl.id) = (b."routeScope", b."organizationId", b."userId", b."slotId")
  JOIN public."WorkspaceAccountService" s
  ON (s."routeScope", s."organizationId", s."userId", s.id) = (sl."routeScope", sl."organizationId", sl."userId", sl."serviceId")`;
const bookingProjection = `b.id, sl."serviceId", s.name AS "serviceName", sl.id AS "slotId",
  sl."startsAt", sl."endsAt", 'confirmed'::text AS status`;

// Keep predicates indexed and projections explicit. User input never supplies
// SQL, a column name, or a schema name. Return at most eight future slots per service.
const recordsSql = {
  services: `SELECT s.id, s.name, CASE WHEN s.active THEN 'active' ELSE 'inactive' END AS status,
      COALESCE((SELECT jsonb_agg(to_jsonb(upcoming) ORDER BY upcoming."startsAt", upcoming.id)
        FROM (SELECT sl.id, sl."startsAt", sl."endsAt" FROM public."WorkspaceAccountSlot" sl
          WHERE (sl."routeScope", sl."organizationId", sl."userId", sl."serviceId") = (s."routeScope", s."organizationId", s."userId", s.id)
            AND s.active AND sl.available AND sl."startsAt" > statement_timestamp()
            AND NOT EXISTS (SELECT 1 FROM public."WorkspaceAccountBooking" b
              JOIN public."WorkspaceAccountSlot" booked ON
                (booked."routeScope", booked."organizationId", booked."userId", booked.id) = (b."routeScope", b."organizationId", b."userId", b."slotId")
              WHERE (b."routeScope", b."organizationId", b."userId") = (s."routeScope", s."organizationId", s."userId")
                AND booked."startsAt" < sl."endsAt" AND booked."endsAt" > sl."startsAt")
          ORDER BY sl."startsAt", sl.id LIMIT 8) upcoming), '[]'::jsonb) AS "availableSlots"
    FROM public."WorkspaceAccountService" s
    WHERE s."routeScope" = $1 AND s."organizationId" = $2 AND s."userId" = $3 AND ($4::uuid IS NULL OR s.id = $4)
      AND ($5::text IS NULL OR (CASE WHEN s.active THEN 'active' ELSE 'inactive' END) = $5)
    ORDER BY s.name, s.id LIMIT $6`,
  bookings: `SELECT ${bookingProjection} FROM public."WorkspaceAccountBooking" b ${slotJoin}
    WHERE b."routeScope" = $1 AND b."organizationId" = $2 AND b."userId" = $3 AND ($4::uuid IS NULL OR b.id = $4)
      AND ($5::text IS NULL OR $5 = 'confirmed')
    ORDER BY sl."startsAt" DESC, b.id LIMIT $6`,
  commercial: `SELECT id, reference, status, "amountMinor", currency, "createdAt"
    FROM public."WorkspaceAccountCommercialRecord" WHERE "routeScope" = $1 AND "organizationId" = $2 AND "userId" = $3
      AND ($4::uuid IS NULL OR id = $4) AND ($5::text IS NULL OR status = $5) AND kind = $7
    ORDER BY "createdAt" DESC, id LIMIT $6`,
};

async function queryRecords(
  tx: TenantTx,
  account: AccountContext,
  input: QueryInput
) {
  const params: unknown[] = [
    account.routeScope,
    account.organizationId,
    account.userId,
    input.id ?? null,
    input.status ?? null,
    input.limit + 1,
  ];
  const commercial = input.table === "orders" || input.table === "invoices";
  if (commercial) {
    params.push(input.table);
  }
  const statement =
    input.table === "services"
      ? recordsSql.services
      : input.table === "bookings"
        ? recordsSql.bookings
        : recordsSql.commercial;
  const { rows } = await tx.query(statement, params);
  return {
    ok: true as const,
    table: input.table,
    records: rows
      .slice(0, input.limit)
      .map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([key, value]) => [
            key,
            value instanceof Date ? value.toISOString() : value,
          ])
        )
      ),
    hasMore: rows.length > input.limit,
  };
}

async function book(
  tx: TenantTx,
  account: AccountContext,
  input: BookingInput,
  requestKey: string
) {
  const owner = [account.routeScope, account.organizationId, account.userId];
  // Lock the account schedule and receipt together. A retry after a lost response
  // waits for COMMIT and sees the original receipt, including after a later move.
  const {
    rows: [scheduleLock],
  } = await tx.query<{ freshSnapshot: boolean }>(
    `SELECT pg_advisory_xact_lock(hashtextextended('workspace-booking:' || $1::text || ':' || $2::uuid::text || ':' || $3::uuid::text, 0)),
      current_setting('transaction_isolation') = 'read committed' AS "freshSnapshot"`,
    owner
  );
  // Overlap and receipt checks after waiting for the lock must see the latest commit.
  if (!scheduleLock?.freshSnapshot) {
    return failure("account_records_unavailable");
  }
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        account.routeScope,
        input.operation,
        input.serviceId.toLowerCase(),
        input.serviceName,
        input.slotId.toLowerCase(),
        input.startsAt,
        input.endsAt,
        input.operation === "update" ? input.bookingId.toLowerCase() : null,
        input.operation === "update"
          ? input.previousSlotId.toLowerCase()
          : null,
      ])
    )
    .digest("hex");
  const {
    rows: [receipt],
  } = await tx.query<{ fingerprint: string; result: Booking }>(
    `SELECT fingerprint, result FROM public."WorkspaceAccountBookingReceipt"
      WHERE "routeScope" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "requestKey" = $4`,
    [...owner, requestKey]
  );
  if (receipt) {
    if (receipt.fingerprint !== fingerprint) {
      return failure("idempotency_conflict");
    }
    return {
      ok: true as const,
      operation: input.operation,
      booking: receipt.result,
      replayed: true,
    };
  }

  const bookingId = input.operation === "update" ? input.bookingId : null;
  if (input.operation === "update") {
    const {
      rows: [previous],
    } = await tx.query<{ slotId: string; upcoming: boolean }>(
      `SELECT b."slotId", sl."startsAt" > statement_timestamp() AS upcoming
        FROM public."WorkspaceAccountBooking" b ${slotJoin}
        WHERE b."routeScope" = $1 AND b."organizationId" = $2 AND b."userId" = $3 AND b.id = $4`,
      [...owner, bookingId]
    );
    if (!previous) {
      return failure("booking_not_found");
    }
    if (
      !previous.upcoming ||
      previous.slotId !== input.previousSlotId.toLowerCase()
    ) {
      return failure("booking_changed");
    }
  }

  const {
    rows: [slot],
  } = await tx.query<{ matches: boolean; available: boolean }>(
    `SELECT (s.id = $5 AND s.name = $6 AND sl."startsAt" = $7::timestamptz AND sl."endsAt" = $8::timestamptz) AS matches,
        (s.active AND sl.available AND sl."startsAt" > statement_timestamp()
         AND NOT EXISTS (SELECT 1 FROM public."WorkspaceAccountBooking" b
           JOIN public."WorkspaceAccountSlot" other ON
             (other."routeScope", other."organizationId", other."userId", other.id) = (b."routeScope", b."organizationId", b."userId", b."slotId")
           WHERE b."routeScope" = $1 AND b."organizationId" = $2 AND b."userId" = $3 AND b.id IS DISTINCT FROM $9::uuid
             AND other."startsAt" < sl."endsAt" AND other."endsAt" > sl."startsAt")) AS available
      FROM public."WorkspaceAccountSlot" sl JOIN public."WorkspaceAccountService" s
        ON (s."routeScope", s."organizationId", s."userId", s.id) = (sl."routeScope", sl."organizationId", sl."userId", sl."serviceId")
      WHERE sl."routeScope" = $1 AND sl."organizationId" = $2 AND sl."userId" = $3 AND sl.id = $4`,
    [
      ...owner,
      input.slotId,
      input.serviceId,
      input.serviceName,
      input.startsAt,
      input.endsAt,
      bookingId,
    ]
  );
  if (!slot || !slot.available) {
    return failure("slot_unavailable");
  }
  if (!slot.matches) {
    return failure("service_changed");
  }

  const mutation =
    input.operation === "create"
      ? `INSERT INTO public."WorkspaceAccountBooking" ("routeScope", "organizationId", "userId", "slotId") VALUES ($1, $2, $3, $4) RETURNING id`
      : `UPDATE public."WorkspaceAccountBooking" SET "slotId" = $4 WHERE "routeScope" = $1 AND "organizationId" = $2 AND "userId" = $3 AND id = $5 RETURNING id`;
  const args = [...owner, input.slotId];
  if (bookingId) {
    args.push(bookingId);
  }
  const {
    rows: [changed],
  } = await tx.query<{ id: string }>(mutation, args);
  if (!changed) {
    return failure("booking_not_found");
  }
  const {
    rows: [booking],
  } = await tx.query<{ result: Booking }>(
    `SELECT to_jsonb(record) AS result FROM (SELECT ${bookingProjection} FROM public."WorkspaceAccountBooking" b ${slotJoin}
      WHERE b."routeScope" = $1 AND b."organizationId" = $2 AND b."userId" = $3 AND b.id = $4) record`,
    [...owner, changed.id]
  );
  // Throw on an inconsistent reread so the entire mutation rolls back.
  if (!booking) {
    throw new Error("booking_receipt_unavailable");
  }
  await tx.query(
    `INSERT INTO public."WorkspaceAccountBookingReceipt" ("routeScope","organizationId","userId","requestKey",fingerprint,result)
    VALUES ($1,$2,$3,$4,$5,$6::text::jsonb)`,
    [...owner, requestKey, fingerprint, JSON.stringify(booking.result)]
  );
  return {
    ok: true as const,
    operation: input.operation,
    booking: booking.result,
    replayed: false,
  };
}

export function createAccountRecordTools(
  account: AccountContext,
  runners: { generalRunner?: TenantRunner; orphansRunner?: TenantRunner } = {}
) {
  async function scoped<T>(work: (tx: TenantTx) => Promise<T>) {
    if (!isUuid(account.organizationId) || !isUuid(account.userId)) {
      return failure("account_not_available");
    }
    if (
      account.routeScope !== "/" &&
      account.routeScope !== "/orphansservice"
    ) {
      return failure("account_not_available");
    }
    try {
      const runner =
        account.routeScope === "/orphansservice"
          ? runners.orphansRunner
          : (runners.generalRunner ??
            (tenantScopeEnabled() ? tenantRunner() : undefined));
      if (!runner) {
        return failure("account_records_unavailable");
      }
      return await withTenantScope(runner, account, async (tx) => {
        await tx.query("SELECT set_config('app.route_scope', $1, true)", [
          account.routeScope,
        ]);
        const { rows } = await tx.query(
          `SELECT 1 FROM public."OrganizationMember" WHERE "organizationId" = $1 AND "userId" = $2`,
          [account.organizationId, account.userId]
        );
        if (!rows.length) {
          return failure("account_not_available");
        }
        return work(tx);
      });
    } catch {
      // A missing table, restricted credential or unavailable database is not
      // an empty result and must never fall back to the primary connection.
      return failure("account_records_unavailable");
    }
  }
  return {
    query_supabase_records: tool({
      description:
        "Read actual records owned by the signed-in user in this workspace. Services include up to eight future available slots with their exact IDs and times. For an empty result, report that no matching records were found. Access and database errors are not evidence of no records.",
      inputSchema: queryAccountRecordSchema,
      execute: async (args) => {
        const parsed = queryAccountRecordSchema.safeParse(args);
        if (!parsed.success) {
          return failure("invalid_input");
        }
        return scoped((tx) => queryRecords(tx, account, parsed.data));
      },
    }),
    create_or_update_booking: tool({
      description:
        "Create or reschedule a real account booking only after explicit approval. Quote an available service and exact slot ID, name, start and end from query_supabase_records. Updates must also identify the booking and its current slot. A conflict requires showing the user new availability.",
      inputSchema: accountBookingSchema,
      needsApproval: true,
      execute: async (args, { toolCallId }) => {
        const parsed = accountBookingSchema.safeParse(args);
        if (!parsed.success || !toolCallId || toolCallId.length > 256) {
          return failure("invalid_input");
        }
        return scoped((tx) => book(tx, account, parsed.data, toolCallId));
      },
    }),
  };
}
