import { afterEach, expect, test, vi } from "vitest";
import { connectRealtimeMedia } from "@/lib/live/realtime-media";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  const track = { kind: "audio", stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const peer = {
    addTrack: vi.fn(),
    connectionState: "new",
    onconnectionstatechange: null as (() => void) | null,
    ontrack: undefined as
      | ((event: { track: typeof track; streams: (typeof stream)[] }) => void)
      | undefined,
    close: vi.fn(),
    createDataChannel: vi.fn(),
    createOffer: vi.fn(async () => ({ type: "offer", sdp: "offer" })),
    setLocalDescription: vi.fn(),
    setRemoteDescription: vi.fn(),
  };
  const getUserMedia = vi.fn(async () => stream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  // Browser code invokes this factory with new, so it needs a constructible function.
  vi.stubGlobal("RTCPeerConnection", function createPeerConnection() {
    return peer;
  });
  return { track, stream, peer, getUserMedia };
}

test("keeps the microphone live during remote audio without opening a browser control channel", async () => {
  const { track, stream, peer } = setup();
  const speaker = { srcObject: null } as HTMLAudioElement;
  const controller = new AbortController();
  const exchangeOffer = vi.fn(async () => "answer");
  await connectRealtimeMedia({
    speaker,
    signal: controller.signal,
    exchangeOffer,
  });
  expect(peer.addTrack).toHaveBeenCalledWith(track, stream);
  expect(exchangeOffer).toHaveBeenCalledWith("offer", controller.signal, {
    type: "server_vad",
    create_response: true,
    interrupt_response: true,
  });
  peer.ontrack?.({ track, streams: [stream] });
  expect(speaker.srcObject).toBe(stream);
  expect(peer.createDataChannel).not.toHaveBeenCalled();
  expect(track.stop).not.toHaveBeenCalled();
  controller.abort();
  expect(track.stop).toHaveBeenCalledOnce();
  expect(peer.close).toHaveBeenCalledOnce();
  expect(speaker.srcObject).toBeNull();
});

test("stops capture even if microphone permission arrives after cancellation", async () => {
  const { track, stream, peer, getUserMedia } = setup();
  let allow!: (captured: typeof stream) => void;
  getUserMedia.mockReturnValueOnce(
    new Promise((resolve) => {
      allow = resolve;
    })
  );
  const controller = new AbortController();
  const exchangeOffer = vi.fn();
  const connection = connectRealtimeMedia({
    speaker: { srcObject: null } as HTMLAudioElement,
    signal: controller.signal,
    exchangeOffer,
  });
  controller.abort();
  allow(stream);
  await expect(connection).rejects.toMatchObject({ name: "AbortError" });
  expect(track.stop).toHaveBeenCalledOnce();
  expect(peer.addTrack).not.toHaveBeenCalled();
  expect(exchangeOffer).not.toHaveBeenCalled();
});

test("releases the microphone and signals teardown when the peer fails", async () => {
  const { track, peer } = setup();
  const speaker = { srcObject: null } as HTMLAudioElement;
  const controller = new AbortController();
  const onConnectionEnded = vi.fn();
  await connectRealtimeMedia({
    speaker,
    signal: controller.signal,
    exchangeOffer: async () => "answer",
    onConnectionEnded,
  });

  peer.connectionState = "disconnected";
  peer.onconnectionstatechange?.();
  expect(track.stop).not.toHaveBeenCalled();

  peer.connectionState = "failed";
  peer.onconnectionstatechange?.();
  controller.abort();

  expect(track.stop).toHaveBeenCalledOnce();
  expect(onConnectionEnded).toHaveBeenCalledOnce();
  expect(peer.close).toHaveBeenCalledOnce();
  expect(speaker.srcObject).toBeNull();
});

test("signaling alone does not establish a voice call and a stalled connection releases the mic", async () => {
  vi.useFakeTimers();
  const { peer, track } = setup();
  const onConnectivityChange = vi.fn();
  const onConnectionEnded = vi.fn();
  await connectRealtimeMedia({
    speaker: { srcObject: null } as HTMLAudioElement,
    signal: new AbortController().signal,
    exchangeOffer: async () => "answer",
    onConnectivityChange,
    onConnectionEnded,
  });
  expect(peer.setRemoteDescription).toHaveBeenCalledOnce();
  expect(onConnectivityChange).not.toHaveBeenCalled();
  vi.advanceTimersByTime(20_000);
  expect(track.stop).toHaveBeenCalledOnce();
  expect(onConnectionEnded).toHaveBeenCalledOnce();
});

test("a recovered voice connection cancels pending teardown", async () => {
  vi.useFakeTimers();
  const { peer, track } = setup();
  const onConnectivityChange = vi.fn();
  const session = await connectRealtimeMedia({
    speaker: { srcObject: null } as HTMLAudioElement,
    signal: new AbortController().signal,
    exchangeOffer: async () => "answer",
    onConnectivityChange,
  });
  for (const state of ["connected", "disconnected", "connected"]) {
    peer.connectionState = state;
    peer.onconnectionstatechange?.();
    vi.advanceTimersByTime(15_000);
  }
  vi.advanceTimersByTime(30_000);
  expect(onConnectivityChange.mock.calls).toEqual([[true], [false], [true]]);
  expect(track.stop).not.toHaveBeenCalled();
  session.close();
  expect(track.stop).toHaveBeenCalledOnce();
});
