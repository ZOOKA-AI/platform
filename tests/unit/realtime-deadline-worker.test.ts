import type postgres from "postgres";
import type { ExpectStatic } from "vitest";
import { beforeEach, expect, test, vi } from "vitest";
import {
  closeCapturedRealtimeCall,
  closeDueRealtimeCall,
  drainDueRealtimeCalls,
} from "@/lib/live/realtime-deadline-worker";

import { projectRealtimeProviderUsageEvent } from "@/lib/live/realtime-provider-usage";

const { settle } = vi.hoisted(() => ({ settle: vi.fn() }));
beforeEach(() => settle.mockReset());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/internal-budget-client", () => ({
  internalBudgetConnection: vi.fn(),
}));
vi.mock("@/lib/saas/internal-execution-budget", () => ({
  reserveInternalExecution: vi.fn(),
  claimInternalExecutionDispatch: vi.fn(),
  settleInternalExecution: settle,
}));

test("marks a due call ended only after provider confirmation", async () => {
  const tx = vi
    .fn()
    .mockResolvedValueOnce([
      { operationId: "operation", liveCallId: "rtc_test" },
    ]);
  const sql = {
    begin: (work: (client: typeof tx) => unknown) => work(tx),
  } as unknown as postgres.Sql;
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(closeDueRealtimeCall(sql, "fixture", fetcher)).rejects.toThrow(
    "hangup failed"
  );
  expect(tx).toHaveBeenCalledTimes(1);

  tx.mockResolvedValueOnce([
    { operationId: "operation", liveCallId: "rtc_test" },
  ]);
  fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await expect(closeDueRealtimeCall(sql, "fixture", fetcher)).resolves.toBe(
    true
  );
  expect(tx).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[1][0]).toBe(
    "https://api.openai.com/v1/realtime/calls/rtc_test/hangup"
  );
});

const usageEvents = [
  { type: "response.created", response: { id: "resp_1" } },
  {
    type: "response.done",
    response: {
      id: "resp_1",
      usage: {
        input_tokens: 1000,
        output_tokens: 500,
        input_token_details: { audio_tokens: 1000 },
        output_token_details: { audio_tokens: 500 },
      },
    },
  },
].flatMap((event) => projectRealtimeProviderUsageEvent(event) ?? []);

function trackedCall(expect: ExpectStatic) {
  const tx = vi.fn().mockResolvedValueOnce([{ operationId: "operation" }]);
  const read = vi.fn().mockResolvedValue([{ operationId: "operation" }]);
  const sql = Object.assign(read, {
    begin: async (work: (client: typeof tx) => unknown) => {
      const result = await work(tx);
      // The final settlement read must run after the end record commits.
      expect(read).not.toHaveBeenCalled();
      return result;
    },
  }) as unknown as postgres.Sql;
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(null, { status: 204 }));
  const call = {
    operationId: "operation",
    callId: "rtc_test",
    sideband: {
      isOpen: vi.fn(() => true),
      close: vi.fn(),
      result: Promise.resolve({ cleanClose: true, events: usageEvents }),
    },
  };
  return { sql, call, tx, read, fetcher };
}

test("settles tracked usage only after the hangup is committed and the sideband drains", async () => {
  const { sql, call, tx, fetcher } = trackedCall(expect);
  const drained = Promise.withResolvers<Awaited<typeof call.sideband.result>>();
  const hangupWrite = Promise.withResolvers<void>();
  call.sideband.result = drained.promise;
  tx.mockReset()
    .mockResolvedValueOnce([{ operationId: "operation" }])
    .mockImplementationOnce(async () => {
      hangupWrite.resolve();
    });
  settle.mockResolvedValue(true);

  const close = closeCapturedRealtimeCall(sql, call, "fixture", fetcher);
  await hangupWrite.promise;
  expect(settle).not.toHaveBeenCalled();
  drained.resolve({ cleanClose: true, events: usageEvents });

  await expect(close).resolves.toEqual({ ended: true, settled: true });
  expect(tx).toHaveBeenCalledTimes(2);
  expect(settle).toHaveBeenCalledExactlyOnceWith(sql, {
    operationId: "operation",
    actualMicros: 20_000,
  });
});

test("records a confirmed hangup but keeps the hold if the sideband closed too soon", async () => {
  const { sql, call, tx, fetcher } = trackedCall(expect);
  call.sideband.isOpen.mockReturnValue(false);
  await expect(
    closeCapturedRealtimeCall(sql, call, "fixture", fetcher)
  ).resolves.toEqual({ ended: true, settled: false });
  expect(tx).toHaveBeenCalledTimes(2);
  expect(settle).not.toHaveBeenCalled();
});

test("does not price incomplete, empty, or unmatched usage after a hangup", async () => {
  for (const capture of [
    { cleanClose: false, events: usageEvents },
    { cleanClose: true, events: [] },
    { cleanClose: true, events: usageEvents.slice(0, 1) },
  ]) {
    const { sql, call, tx, fetcher } = trackedCall(expect);
    call.sideband.result = Promise.resolve(capture);
    await expect(
      closeCapturedRealtimeCall(sql, call, "fixture", fetcher)
    ).resolves.toEqual({ ended: true, settled: false });
    expect(tx).toHaveBeenCalledTimes(2);
  }
  expect(settle).not.toHaveBeenCalled();
});

test("leaves the durable deadline to retry an unconfirmed provider hangup", async () => {
  const { sql, call, tx, fetcher } = trackedCall(expect);
  fetcher.mockResolvedValue(new Response(null, { status: 503 }));
  await expect(
    closeCapturedRealtimeCall(sql, call, "fixture", fetcher)
  ).rejects.toThrow("hangup failed");
  expect(tx).toHaveBeenCalledTimes(1);
  expect(call.sideband.close).not.toHaveBeenCalled();
  expect(settle).not.toHaveBeenCalled();
});

test("never hangs up or settles a call that was already closed by another worker", async () => {
  const { sql, call, tx, fetcher } = trackedCall(expect);
  tx.mockReset().mockResolvedValueOnce([{ ended: true }]);
  await expect(
    closeCapturedRealtimeCall(sql, call, "fixture", fetcher)
  ).resolves.toEqual({ ended: true, settled: false });
  expect(fetcher).not.toHaveBeenCalled();
  expect(settle).not.toHaveBeenCalled();
});

test("hangs up the server-held provider call when its ledger row disappears, without settling", async () => {
  const { sql, call, tx, fetcher } = trackedCall(expect);
  tx.mockReset().mockResolvedValueOnce([]);
  await expect(
    closeCapturedRealtimeCall(sql, call, "fixture", fetcher)
  ).resolves.toEqual({ ended: true, settled: false });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(tx).toHaveBeenCalledOnce();
  expect(settle).not.toHaveBeenCalled();
});

test("bounds the closure backlog per pass and stops at an empty queue", async () => {
  const backlog = vi.fn(async () => true);
  await expect(drainDueRealtimeCalls(backlog)).resolves.toBe(4);
  expect(backlog).toHaveBeenCalledTimes(4);
  const shortQueue = vi
    .fn<() => Promise<boolean>>()
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  await expect(drainDueRealtimeCalls(shortQueue)).resolves.toBe(1);
  expect(shortQueue).toHaveBeenCalledTimes(2);
});
