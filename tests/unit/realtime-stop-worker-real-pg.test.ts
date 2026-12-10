import assert from "node:assert/strict";
import postgres from "postgres";
import { afterAll, beforeAll, describe, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  holdStopWorkerLease,
  stopWorkerAlive,
} from "@/lib/live/realtime-stop-worker";

/**
 * The stop-worker proof on a real server: visible only while a tagged session holds the lease,
 * gone the moment that session ends, and a second worker cannot take a held lease.
 */

const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;

describe.skipIf(!ADMIN)("realtime stop worker lease on real PostgreSQL", () => {
  let reader: ReturnType<typeof postgres>;

  beforeAll(() => {
    reader = postgres(ADMIN as string, { max: 1 });
  });

  afterAll(async () => {
    await reader.end();
  });

  test("no worker, no proof", async () => {
    assert.equal(await stopWorkerAlive(reader), false);
  });

  test("a live, fresh worker is proof; a second one cannot take the lease", async () => {
    const lease = await holdStopWorkerLease(ADMIN as string);
    assert.ok(lease);
    await lease.beat();
    assert.equal(await stopWorkerAlive(reader), true);
    const second = await holdStopWorkerLease(ADMIN as string);
    assert.equal(second, null);
    await lease.release();
    assert.equal(await stopWorkerAlive(reader), false);
  });

  test("a session holding the lock without the worker tag is not proof", async () => {
    const impostor = postgres(ADMIN as string, {
      max: 1,
      connection: { application_name: "something-else" },
    });
    await impostor`SELECT pg_advisory_lock(727471, 1)`;
    assert.equal(await stopWorkerAlive(reader), false);
    await impostor`SELECT pg_advisory_unlock(727471, 1)`;
    await impostor.end();
  });

  test("a dead worker (connection gone) stops being proof at once", async () => {
    const lease = await holdStopWorkerLease(ADMIN as string);
    assert.ok(lease);
    await lease.beat();
    assert.equal(await stopWorkerAlive(reader), true);
    const [{ pid }] = await reader`
      SELECT pid FROM pg_stat_activity WHERE application_name = 'zooka-realtime-stop-worker' LIMIT 1`;
    await reader`SELECT pg_terminate_backend(${pid})`;
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(await stopWorkerAlive(reader), false);
    await lease.release().catch(() => undefined);
  });
});
