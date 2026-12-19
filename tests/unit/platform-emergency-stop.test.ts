import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

interface Row {
  value: unknown;
  note: string | null;
  updatedBy: string | null;
  updatedAt: Date | null;
}

const state: {
  row: Row | null;
  failure: (Error & { code?: string }) | null;
  inserted: Record<string, unknown>[];
  conflict: Record<string, unknown>[];
} = { row: null, failure: null, inserted: [], conflict: [] };

vi.mock("@/lib/db/queries", () => ({
  adminDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            if (state.failure) {
              throw state.failure;
            }
            return state.row ? [state.row] : [];
          },
        }),
      }),
    }),
    insert: () => ({
      values: (values: Record<string, unknown>) => ({
        onConflictDoUpdate: async (conflict: Record<string, unknown>) => {
          state.inserted.push(values);
          state.conflict.push(conflict);
          state.row = {
            value: values.value as unknown,
            note: (values.note as string) ?? null,
            updatedBy: (values.updatedBy as string) ?? null,
            updatedAt: (values.updatedAt as Date) ?? null,
          };
        },
      }),
    }),
  }),
}));

const { readEmergencyStop, writeEmergencyStop, isPlatformStopped } =
  await import("@/lib/platform/emergency-stop");

/**
 * The switch has to survive the two situations that actually happen: no row yet, and a database
 * where the migration has not run. "Missing table" must not read as "stopped", or applying a
 * migration becomes a platform outage.
 */
beforeEach(() => {
  state.row = null;
  state.failure = null;
  state.inserted = [];
  state.conflict = [];
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("emergency stop flag", () => {
  it("reads as running when no row has ever been written", async () => {
    const result = await readEmergencyStop();
    expect(result).toEqual({
      engaged: false,
      configured: true,
      reason: null,
      updatedBy: null,
      updatedAt: null,
      detail: null,
    });
  });

  it("reports a stored stop with its reason and author", async () => {
    state.row = {
      value: { engaged: true, reason: "model provider incident" },
      note: "model provider incident",
      updatedBy: "user-1",
      updatedAt: new Date("2026-12-02T12:00:00.000Z"),
    };

    const result = await readEmergencyStop();
    expect(result.engaged).toBe(true);
    expect(result.configured).toBe(true);
    expect(result.reason).toBe("model provider incident");
    expect(result.updatedBy).toBe("user-1");
    expect(result.updatedAt).toBe("2026-12-02T12:00:00.000Z");
  });

  it("treats a missing PlatformFlag table as unconfigured, not as a stop", async () => {
    const missing = Object.assign(
      new Error('relation "PlatformFlag" does not exist'),
      { code: "42P01" }
    );
    state.failure = missing;

    const result = await readEmergencyStop();
    expect(result.engaged).toBe(false);
    expect(result.configured).toBe(false);
    expect(result.detail).toContain("0076");
  });

  it("keeps a stored stop in force when the value is not an object", async () => {
    state.row = { value: "true", note: null, updatedBy: null, updatedAt: null };
    const result = await readEmergencyStop();
    expect(result.engaged).toBe(false);
  });

  it("upserts on the key so repeated stops share one row, then reads back engaged", async () => {
    await writeEmergencyStop({
      engaged: true,
      reason: "provider outage",
      actorUserId: "user-1",
    });

    expect(state.inserted).toHaveLength(1);
    expect(state.conflict[0]).toMatchObject({ target: expect.anything() });

    const after = await readEmergencyStop();
    expect(after.engaged).toBe(true);
    expect(after.reason).toBe("provider outage");
  });

  it("answers the agent bridge with stopped only when the flag is engaged", async () => {
    expect((await isPlatformStopped()).stopped).toBe(false);

    state.row = {
      value: { engaged: true },
      note: null,
      updatedBy: null,
      updatedAt: null,
    };
    expect((await isPlatformStopped()).stopped).toBe(true);
  });
});
