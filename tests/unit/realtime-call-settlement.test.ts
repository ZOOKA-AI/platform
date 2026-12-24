import type postgres from "postgres";
import { expect, test, vi } from "vitest";
import { openInternalRealtimeCall } from "@/lib/live/realtime-internal-call";
import type { RealtimeSideband } from "@/lib/live/realtime-sideband";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/internal-budget-client", () => ({
  internalBudgetConnection: vi.fn(),
}));

const operationId = "c679c9b1-a851-41f0-b033-91967ffc8ee6";
const input = {
  apiKey: "test-key",
  offer: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n",
  operationId,
  reservedMicros: 50_000,
  maxDurationMs: 1000,
};

test("reserves, opens, closes and settles a call using provider usage exactly once", async () => {
  const reserveTransaction = vi
    .fn()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ month: "2026-12-01", crosses_month: false }])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ total: "0" }])
    .mockResolvedValueOnce([]);
  const capture = Promise.withResolvers<Awaited<RealtimeSideband["result"]>>();
  const closeTransaction = vi
    .fn()
    .mockResolvedValueOnce([{ operationId }])
    .mockImplementationOnce(async () => {
      capture.resolve({
        cleanClose: true,
        events: [
          { type: "response.created", responseId: "response-1" },
          {
            type: "response.done",
            responseId: "response-1",
            usage: {
              textInput: 0,
              cachedTextInput: 0,
              textOutput: 0,
              audioInput: 1000,
              cachedAudioInput: 0,
              audioOutput: 500,
              imageInput: 0,
              cachedImageInput: 0,
            },
          },
        ],
      });
      return [];
    });
  const sql = vi
    .fn()
    .mockResolvedValueOnce([{ deadline_ms: "2000", maxDurationMs: 1000 }])
    .mockResolvedValue([{ operationId }]);
  const begin = vi
    .fn()
    .mockImplementationOnce((run) => run(reserveTransaction))
    .mockImplementationOnce((run) => run(closeTransaction));
  const connection = Object.assign(sql, { begin }) as unknown as postgres.Sql;
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response("v=0", {
        headers: { location: "/v1/realtime/calls/rtc_test" },
      })
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  const call = await openInternalRealtimeCall(input, undefined, {
    connect: async () => connection,
    fetcher,
    now: () => 1000,
    openSideband: async () => ({
      isOpen: () => true,
      close: vi.fn(),
      result: capture.promise,
    }),
  });

  expect(call.answer).toBe("v=0");
  expect(reserveTransaction.mock.calls[4].slice(1)).toEqual([
    operationId,
    "2026-12-01",
    "live",
    1000,
    50_000,
  ]);
  expect(sql.mock.calls[2].slice(1)).toEqual(["rtc_test", operationId]);
  await expect(Promise.all([call.close(), call.close()])).resolves.toEqual([
    { ended: true, settled: true },
    { ended: true, settled: true },
  ]);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(closeTransaction).toHaveBeenCalledTimes(2);
  expect(sql.mock.calls[4].slice(1)).toEqual([
    20_000,
    operationId,
    20_000,
    20_000,
  ]);
  expect(sql).toHaveBeenCalledTimes(5);
});
