import "server-only";

import { eq } from "drizzle-orm";
import type { EmergencyState } from "@/lib/admin/control-types";
import { pgError } from "@/lib/db/errors";
import { adminDb } from "@/lib/db/queries";
import { platformFlag } from "@/lib/db/schema";

/**
 * The platform-wide emergency stop.
 *
 * The command center button is only honest if something reads the flag, so this module is the
 * single reader and writer: the admin API flips it, and the agent bridge asks it before doing any
 * work. Keeping both ends here means a second enforcement point cannot drift from the switch.
 *
 * Failure policy is deliberately asymmetric:
 * - Reading a *missing table* is not "stopped". A migration that has not been applied must not
 *   take the platform down, so the read reports `configured: false` and callers continue.
 * - Reading a *broken database* is not "running" either, but blocking every request on an
 *   unrelated outage would turn a database blip into a full stop, so it also continues and the
 *   reason is surfaced in the admin panel instead.
 * A stop that is actually stored always wins.
 */
export const EMERGENCY_STOP_KEY = "emergency_stop";

interface FlagValue {
  engaged?: boolean;
  reason?: string | null;
}

function parseFlagValue(raw: unknown): FlagValue {
  return raw && typeof raw === "object" ? (raw as FlagValue) : {};
}

export async function readEmergencyStop(): Promise<EmergencyState> {
  try {
    const [row] = await adminDb()
      .select({
        value: platformFlag.value,
        note: platformFlag.note,
        updatedBy: platformFlag.updatedBy,
        updatedAt: platformFlag.updatedAt,
      })
      .from(platformFlag)
      .where(eq(platformFlag.key, EMERGENCY_STOP_KEY))
      .limit(1);

    if (!row) {
      return {
        engaged: false,
        configured: true,
        reason: null,
        updatedBy: null,
        updatedAt: null,
        detail: null,
      };
    }

    const value = parseFlagValue(row.value);
    return {
      engaged: value.engaged === true,
      configured: true,
      reason: value.reason ?? row.note ?? null,
      updatedBy: row.updatedBy ?? null,
      updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
      detail: null,
    };
  } catch (error) {
    const details = pgError(error);
    const missing =
      details.code === "42P01" || /does not exist/i.test(details.message);
    return {
      engaged: false,
      configured: !missing,
      reason: null,
      updatedBy: null,
      updatedAt: null,
      detail: missing
        ? "PlatformFlag is missing: migration 0076 has not been applied here."
        : details.message.slice(0, 160),
    };
  }
}

/**
 * Flipping the switch. Upsert on the key so the first stop and the hundredth share one row, and
 * the note is kept next to the value so the audit log and the panel tell the same story.
 */
export async function writeEmergencyStop(input: {
  engaged: boolean;
  reason: string;
  actorUserId: string;
}): Promise<EmergencyState> {
  const value: FlagValue = { engaged: input.engaged, reason: input.reason };

  await adminDb()
    .insert(platformFlag)
    .values({
      key: EMERGENCY_STOP_KEY,
      value,
      note: input.reason,
      updatedBy: input.actorUserId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: platformFlag.key,
      set: {
        value,
        note: input.reason,
        updatedBy: input.actorUserId,
        updatedAt: new Date(),
      },
    });

  return readEmergencyStop();
}

/** The one question the agent bridge asks before it does any work. */
export async function isPlatformStopped(): Promise<{
  stopped: boolean;
  state: EmergencyState;
}> {
  const state = await readEmergencyStop();
  return { stopped: state.engaged, state };
}
