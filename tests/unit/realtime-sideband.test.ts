import { CloseEvent, MessageEvent, type WebSocket } from "undici";
import { expect, test, vi } from "vitest";
import { totalRealtimeProviderUsage } from "@/lib/live/realtime-provider-usage";
import { openRealtimeSideband } from "@/lib/live/realtime-sideband";

class FakeSocket extends EventTarget {
  readyState = 0;
  close = vi.fn(() => {
    this.readyState = 3;
  });

  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  message(event: unknown) {
    this.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify(event) })
    );
  }

  remoteClose() {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close", { code: 1000, wasClean: true }));
  }
}

test("authenticates to the provider sideband and retains only normalized billing fields", async () => {
  const socket = new FakeSocket();
  const connect = vi.fn(() => socket as unknown as WebSocket);
  let ready = false;
  const connecting = openRealtimeSideband(
    "rtc_fixture",
    "fixture-key",
    30_000,
    connect
  );
  connecting.then(() => {
    ready = true;
  });
  expect(connect.mock.calls).toHaveLength(1);
  expect(connect).toHaveBeenCalledWith(
    new URL("wss://api.openai.com/v1/realtime?call_id=rtc_fixture"),
    "fixture-key"
  );
  await Promise.resolve();
  expect(ready).toBe(false);
  socket.open();
  const capture = await connecting;
  expect(capture.isOpen()).toBe(true);

  socket.message({
    type: "response.created",
    response: { id: "res_1", output: ["private conversation"] },
  });
  socket.message({
    type: "response.done",
    response: {
      id: "res_1",
      output: ["private conversation"],
      usage: {
        input_tokens: 100,
        output_tokens: 4,
        input_token_details: { audio_tokens: 100 },
        output_token_details: { audio_tokens: 4 },
      },
    },
  });
  socket.remoteClose();
  const result = await capture.result;
  expect(result.cleanClose).toBe(true);
  expect(
    totalRealtimeProviderUsage({ complete: true, events: result.events })
  ).toMatchObject({ audioInput: 100, audioOutput: 4 });
  expect(JSON.stringify(result)).not.toContain("private conversation");
  expect(capture.isOpen()).toBe(false);
});

test("marks a socket error incomplete even if a clean close follows it", async () => {
  const socket = new FakeSocket();
  const opening = openRealtimeSideband(
    "rtc_fixture",
    "fixture-key",
    30_000,
    () => socket as unknown as WebSocket
  );
  socket.open();
  const capture = await opening;
  socket.message({ type: "response.done", response: { id: "res_1" } });
  socket.remoteClose();
  await expect(capture.result).resolves.toEqual({
    cleanClose: false,
    events: [],
  });
  expect(socket.close).toHaveBeenCalledOnce();
});

test("rejects failed connection and invalid call IDs without accepting usage", async () => {
  const socket = new FakeSocket();
  const connect = vi.fn(() => socket as unknown as WebSocket);
  await expect(
    openRealtimeSideband(
      "rtc_x?other=malformed",
      "fixture-key",
      30_000,
      connect
    )
  ).rejects.toThrow("Invalid Realtime sideband request.");
  expect(connect).not.toHaveBeenCalled();

  const opening = openRealtimeSideband(
    "rtc_fixture",
    "fixture-key",
    30_000,
    connect
  );
  socket.dispatchEvent(new Event("error"));
  await expect(opening).rejects.toThrow("Realtime sideband did not open.");
});
