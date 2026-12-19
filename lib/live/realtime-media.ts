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
  onConnectionEnded?: () => void;
}

/** Establish direct audio in both directions. The caller owns authenticated signaling. */
export async function connectRealtimeMedia({
  speaker,
  exchangeOffer,
  signal,
  onConnectionEnded,
}: RealtimeMediaOptions): Promise<RealtimeMediaSession> {
  signal.throwIfAborted();
  const peer = new RTCPeerConnection();
  let microphone: MediaStream | undefined;
  let closed = false;
  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    signal.removeEventListener("abort", close);
    peer.onconnectionstatechange = null;
    for (const track of microphone?.getTracks() ?? []) {
      track.stop();
    }
    peer.close();
    speaker.srcObject = null;
  };
  signal.addEventListener("abort", close, { once: true });
  peer.onconnectionstatechange = () => {
    if (
      peer.connectionState !== "failed" &&
      peer.connectionState !== "closed"
    ) {
      return;
    }
    close();
    onConnectionEnded?.();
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
