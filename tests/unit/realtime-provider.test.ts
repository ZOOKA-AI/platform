import { expect, test, vi } from "vitest";
import { createRealtimeCall } from "@/lib/live/realtime-provider";

vi.mock("server-only", () => ({}));

test("denied admission never calls the model", async () => {
  const fetcher = vi.fn();
  const recordCall = vi.fn();
  await expect(
    createRealtimeCall(
      "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n",
      "key",
      {
        admit: async () => false,
        recordCall,
      },
      fetcher
    )
  ).rejects.toThrow("admission denied");
  expect(fetcher).not.toHaveBeenCalled();
  expect(recordCall).not.toHaveBeenCalled();
});

test("uses provider-side interruption and records the call before returning SDP", async () => {
  const recordCall = vi.fn();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    new Response("v=0\r\n", {
      headers: { location: "/v1/realtime/calls/rtc_test" },
    })
  );
  await expect(
    createRealtimeCall(
      "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n",
      "key",
      {
        admit: async () => true,
        recordCall,
      },
      fetcher
    )
  ).resolves.toBe("v=0\r\n");
  const form = fetcher.mock.calls[0][1]?.body as FormData;
  expect(JSON.parse(String(form.get("session")))).toMatchObject({
    model: "gpt-realtime-2.1-mini",
    audio: { input: { turn_detection: { interrupt_response: true } } },
  });
  expect(recordCall).toHaveBeenCalledWith("rtc_test");
});

test("hangs up if the provider call cannot be recorded", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response("v=0", {
        headers: { location: "/v1/realtime/calls/rtc_test" },
      })
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await expect(
    createRealtimeCall(
      "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n",
      "key",
      {
        admit: async () => true,
        recordCall: async () => {
          throw new Error("database unavailable");
        },
      },
      fetcher
    )
  ).rejects.toThrow("database unavailable");
  expect(fetcher.mock.calls[1][0]).toBe(
    "https://api.openai.com/v1/realtime/calls/rtc_test/hangup"
  );
});

test("rejects browser data-channel offers before reserving or calling the provider", async () => {
  const admit = vi.fn(async () => true);
  const fetcher = vi.fn<typeof fetch>();
  const offer =
    "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
  await expect(
    createRealtimeCall(offer, "key", { admit, recordCall: vi.fn() }, fetcher)
  ).rejects.toThrow("Invalid Realtime call request");
  expect(admit).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});
