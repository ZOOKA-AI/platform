export interface RealtimeMediaSession {
  close: () => void;
}

// Provider-side VAD cancels the active response and truncates unplayed WebRTC
// audio. This session policy does not cancel independently queued project jobs.
export const REALTIME_TURN_DETECTION = {
  type: "server_vad",
  create_response: true,
  interrupt_response: true,
} as const;

interface RealtimeMediaOptions {
  speaker: HTMLAudioElement;
  exchangeOffer: (
    offer: string,
    signal: AbortSignal,
    turnDetection: typeof REALTIME_TURN_DETECTION
  ) => Promise<string>;
  signal: AbortSignal;
  onConnectivityChange?: (connected: boolean) => void;
  onConnectionEnded?: () => void;
}

/** Establish direct audio in both directions. The caller owns authenticated signaling. */
export async function connectRealtimeMedia({
  speaker,
  exchangeOffer,
  signal,
  onConnectivityChange,
  onConnectionEnded,
}: RealtimeMediaOptions): Promise<RealtimeMediaSession> {
  signal.throwIfAborted();
  const peer = new RTCPeerConnection();
  let microphone: MediaStream | undefined;
  let closed = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    clearTimeout(deadline);
    signal.removeEventListener("abort", close);
    peer.onconnectionstatechange = null;
    for (const track of microphone?.getTracks() ?? []) {
      track.stop();
    }
    peer.close();
    speaker.srcObject = null;
  };
  signal.addEventListener("abort", close, { once: true });
  const fail = () => {
    if (closed) {
      return;
    }
    close();
    onConnectionEnded?.();
  };
  const waitForConnection = () => {
    deadline ??= setTimeout(fail, 20_000);
  };
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === "connected") {
      clearTimeout(deadline);
      deadline = undefined;
      onConnectivityChange?.(true);
    } else if (peer.connectionState === "disconnected") {
      waitForConnection();
      onConnectivityChange?.(false);
    } else if (
      peer.connectionState === "failed" ||
      peer.connectionState === "closed"
    ) {
      fail();
    }
  };

  try {
    microphone = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    });
    if (closed) {
      for (const track of microphone.getTracks()) {
        track.stop();
      }
      signal.throwIfAborted();
    }
    for (const track of microphone.getAudioTracks()) {
      peer.addTrack(track, microphone);
    }
    peer.ontrack = ({ track, streams }) => {
      if (!closed && track.kind === "audio") {
        speaker.srcObject = streams[0] ?? new MediaStream([track]);
      }
    };
    // Only start timing once the user has granted microphone permission.
    waitForConnection();
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    if (!offer.sdp) {
      throw new Error("Realtime audio offer is missing SDP.");
    }
    const answer = await exchangeOffer(
      offer.sdp,
      signal,
      REALTIME_TURN_DETECTION
    );
    signal.throwIfAborted();
    await peer.setRemoteDescription({ type: "answer", sdp: answer });
    signal.throwIfAborted();
    return { close };
  } catch (error) {
    close();
    throw error;
  }
}
