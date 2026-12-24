import "server-only";

import postgres from "postgres";

/**
 * Proof that the independent stop worker is alive, computed from PostgreSQL itself.
 *
 * Owner rule (#471): no live call may start unless something outside the request that opened
 * it can hang it up at the deadline. The request's own supervisor dies with its function; the
 * persistent worker in scripts/selfhost/scheduler-loop.ts is the independent stop. Starting a
 * call therefore requires that worker to be visibly running right now:
 *
 * - it holds a session advisory lock (two-key form, so pg_locks shows the keys exactly), and
 * - the session holding that lock is tagged with STOP_WORKER_APP and has touched the server
 *   within FRESH_SECONDS.
 *
 * A worker that crashed releases the lock with its connection; one that hangs stops touching
 * the server. Either way the check fails and no call starts. The worker must use a session
 * (direct) connection: through a transaction pooler the tag does not reach the server and the
 * check fails closed, which is the safe direction.
 */

export const STOP_WORKER_APP = "zooka-realtime-stop-worker";
const LOCK_CLASS = 727_471;
const LOCK_OBJECT = 1;
const FRESH_SECONDS = 10;

export async function stopWorkerAlive(sql: postgres.Sql): Promise<boolean> {
  const [row] = await sql<{ alive: boolean }[]>`
    SELECT EXISTS (
      SELECT 1
      FROM pg_locks l
      JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE l.locktype = 'advisory' AND l.granted
        AND l.classid = ${LOCK_CLASS}::oid AND l.objid = ${LOCK_OBJECT}::oid AND l.objsubid = 2
        AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
        AND a.application_name = ${STOP_WORKER_APP}
        AND (a.state = 'active' OR a.state_change > clock_timestamp() - make_interval(secs => ${FRESH_SECONDS}))
    ) AS alive
  `;
  return row?.alive === true;
}

export interface StopWorkerLease {
  /** Touches the server so the lease reads as fresh. Throws when the connection is gone. */
  beat: () => Promise<void>;
  release: () => Promise<void>;
}

/**
 * Taken by the persistent worker. Returns null when another live worker already holds it;
 * that worker is then the proof, and this one still drains due calls safely (SKIP LOCKED).
 */
export async function holdStopWorkerLease(
  url: string
): Promise<StopWorkerLease | null> {
  const sql = postgres(url, {
    max: 1,
    prepare: false,
    idle_timeout: 0,
    connection: { application_name: STOP_WORKER_APP },
  });
  const [lock] = await sql<{ ok: boolean }[]>`
    SELECT pg_try_advisory_lock(${LOCK_CLASS}::int, ${LOCK_OBJECT}::int) AS ok
  `;
  if (!lock?.ok) {
    await sql.end({ timeout: 5 });
    return null;
  }
  return {
    async beat() {
      // A reconnect silently drops a session lock, so the lock is re-checked on every beat and
      // taken again on the new session if it is free. If another worker took it meanwhile, that
      // worker is the proof; nothing is lost either way.
      await sql`
        SELECT CASE WHEN EXISTS (
          SELECT 1 FROM pg_locks
          WHERE pid = pg_backend_pid() AND locktype = 'advisory' AND granted
            AND classid = ${LOCK_CLASS}::oid AND objid = ${LOCK_OBJECT}::oid AND objsubid = 2
        ) THEN true ELSE pg_try_advisory_lock(${LOCK_CLASS}::int, ${LOCK_OBJECT}::int) END
      `;
    },
    async release() {
      await sql`SELECT pg_advisory_unlock(${LOCK_CLASS}::int, ${LOCK_OBJECT}::int)`.catch(
        () => undefined
      );
      await sql.end({ timeout: 5 });
    },
  };
}
