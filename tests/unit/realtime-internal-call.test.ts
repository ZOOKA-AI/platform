import { expect, test, vi } from "vitest";
import { openInternalRealtimeCall } from "@/lib/live/realtime-internal-call";

const { connect, reserve, claim, closeCaptured, deadlineSupervisor } =
  vi.hoisted(() => ({
    connect: vi.fn(),
    reserve: vi.fn(),
    claim: vi.fn(),
    closeCaptured: vi.fn(),
    deadlineSupervisor: vi.fn(),
  }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/live/realtime-deadline-worker", () => ({
  closeCapturedRealtimeCall: closeCaptured,
  realtimeDeadlineSupervisor: deadlineSupervisor,
}));
vi.mock("@/lib/db/internal-budget-client", () => ({
  internalBudgetConnection: connect,
}));
vi.mock("@/lib/saas/internal-execution-budget", () => ({
  reserveInternalExecution: reserve,
  claimInternalExecutionDispatch: claim,
}));

test("reserves and claims once and registers an end deadline before provider creation", async () => {
  const events: string[] = [];
  connect.mockResolvedValue("finance");
  reserve.mockImplementation(async () => {
    events.push("reserve");
    return "reserved";
  });
  claim.mockImplementation(async () => {
    events.push("claim");
    return { deadlineMs: 2000 };
  });
  const supervisor = {
    register: vi.fn(async () => {
      events.push("register");
    }),
    attach: vi.fn(async () => {
      events.push("attach");
    }),
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
    events.push("provider");
    return new Response("v=0", {
      headers: { location: "/v1/realtime/calls/rtc_test" },
    });
  });
  const input = {
    operationId: "call-op",
    offer: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n",
    apiKey: "fixture",
    maxDurationMs: 1000,
    reservedMicros: 50,
  };

  const capture = Promise.withResolvers<{ cleanClose: boolean; events: [] }>();
  const sideband = {
    close: vi.fn(),
    isOpen: () => true,
    result: capture.promise,
  };
  const openSideband = vi.fn(async () => {
    events.push("sideband");
    return sideband;
  });
  const dependencies = { fetcher, now: () => 1000, openSideband };
  deadlineSupervisor.mockReturnValue(supervisor);
  const call = await openInternalRealtimeCall(input, undefined, dependencies);
  expect(deadlineSupervisor).toHaveBeenCalledWith("finance");
  expect(call).toMatchObject({ answer: "v=0", callId: "rtc_test" });
  expect(events).toEqual([
    "reserve",
    "claim",
    "register",
    "provider",
    "attach",
    "sideband",
  ]);
  expect(openSideband).toHaveBeenCalledWith("rtc_test", "fixture", 1000);
  expect(supervisor.register).toHaveBeenCalledWith("call-op", 2000);
  expect(supervisor.attach).toHaveBeenCalledWith("call-op", "rtc_test");

  closeCaptured.mockResolvedValue({ ended: true, settled: true });
  capture.resolve({ cleanClose: false, events: [] });
  await vi.waitFor(() => expect(closeCaptured).toHaveBeenCalledTimes(1));
  await expect(Promise.all([call.close(), call.close()])).resolves.toEqual([
    { ended: true, settled: true },
    { ended: true, settled: true },
  ]);
  expect(closeCaptured).toHaveBeenCalledExactlyOnceWith(
    "finance",
    { operationId: "call-op", callId: "rtc_test", sideband },
    "fixture",
    fetcher
  );

  reserve.mockResolvedValueOnce("duplicate");
  await expect(
    openInternalRealtimeCall(input, supervisor, dependencies)
  ).rejects.toThrow("admission denied");
  expect(fetcher).toHaveBeenCalledOnce();
});

test("never returns SDP without sideband coverage", async () => {
  connect.mockResolvedValue("finance");
  reserve.mockResolvedValue("reserved");
  claim.mockResolvedValue({ deadlineMs: 2000 });
  const supervisor = { register: vi.fn(), attach: vi.fn() };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response("v=0", {
        headers: { location: "/v1/realtime/calls/rtc_test" },
      })
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  const openSideband = vi
    .fn()
    .mockRejectedValue(new Error("sideband did not open"));
  await expect(
    openInternalRealtimeCall(
      {
        operationId: "call-op",
        offer: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n",
        apiKey: "fixture",
        maxDurationMs: 1000,
        reservedMicros: 50,
      },
      supervisor,
      { fetcher, now: () => 1000, openSideband }
    )
  ).rejects.toThrow("sideband did not open");
  expect(fetcher.mock.calls[1][0]).toBe(
    "https://api.openai.com/v1/realtime/calls/rtc_test/hangup"
  );
});
