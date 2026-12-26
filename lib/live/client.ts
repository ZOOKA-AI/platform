import { ConnectionState, Room, Track } from "livekit-client";

type LiveTokenResponse =
  | { configured: false; reason: string }
  | {
      configured: true;
      url: string;
      room: string;
      token: string;
      expiresAt: number;
    };

type PreparedToken = Extract<LiveTokenResponse, { configured: true }> & {
  slug: string;
};

const ROOM_SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;

export async function fetchLiveToken(slug: string): Promise<LiveTokenResponse> {
  if (!ROOM_SLUG.test(slug)) {
    throw new Error("Invalid live session slug.");
  }

  const response = await fetch("/api/live/token", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ slug }),
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Live session setup failed (HTTP ${response.status}).`);
  }

  if (
    typeof payload === "object" &&
    payload !== null &&
    "configured" in payload &&
    payload.configured === false &&
    "reason" in payload &&
    typeof payload.reason === "string"
  ) {
    return { configured: false, reason: payload.reason };
  }

  if (!response.ok) {
    const message =
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : `Live session setup failed (HTTP ${response.status}).`;
    throw new Error(message);
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    !("configured" in payload) ||
    payload.configured !== true ||
    !("room" in payload) ||
    typeof payload.room !== "string" ||
    !payload.room.trim() ||
    !("url" in payload) ||
    typeof payload.url !== "string" ||
    !("token" in payload) ||
    typeof payload.token !== "string" ||
    !("expiresAt" in payload) ||
    typeof payload.expiresAt !== "number"
  ) {
    throw new Error("The live session token response was invalid.");
  }

  return {
    configured: true,
    room: payload.room,
    url: payload.url,
    token: payload.token,
    expiresAt: payload.expiresAt,
  };
}

export function createLiveSessionClient() {
  const room = new Room({ adaptiveStream: true, dynacast: true });
  let preparedToken: PreparedToken | null = null;
  // The same chat slug can name either a personal or a workspace room.
  // Keep only the destination after consuming the web participant's grant.
  let target: Pick<PreparedToken, "slug" | "room" | "url"> | null = null;
  let generation = 0;
  const changed = "Live room changed. Reopen the session to share.";

  function reset() {
    generation++;
    target = null;
    preparedToken = null;
  }

  function matches(grant: Pick<PreparedToken, "room" | "url">) {
    return target?.room === grant.room && target.url === grant.url;
  }

  return {
    room,
    reset,
    async prepare(slug: string) {
      reset();
      const request = generation;
      const response = await fetchLiveToken(slug);
      if (request !== generation) {
        throw new Error(changed);
      }
      if (response.configured) {
        target = { slug, room: response.room, url: response.url };
      }
      preparedToken = response.configured ? { ...response, slug } : null;
      return response;
    },
    async nativeScreenTarget(slug: string) {
      const request = generation;
      // A prepared room also supports sharing before joining from the web.
      const valid = () =>
        request === generation &&
        target?.slug === slug &&
        (room.state === ConnectionState.Connected
          ? room.name === target.room
          : room.state === ConnectionState.Disconnected &&
            preparedToken !== null);
      if (!valid()) {
        throw new Error(changed);
      }
      const grant = await fetchLiveToken(slug);
      if (!valid()) {
        throw new Error(changed);
      }
      if (!grant.configured || !matches(grant)) {
        // Never reuse a prepared web grant after learning its destination changed.
        preparedToken = null;
        throw new Error(changed);
      }
      return grant;
    },
    async connect(slug: string) {
      if (!ROOM_SLUG.test(slug)) {
        throw new Error("Invalid live session slug.");
      }

      const request = ++generation;
      let token = preparedToken?.slug === slug ? preparedToken : null;
      preparedToken = null;
      if (!token || token.expiresAt <= Math.floor(Date.now() / 1000)) {
        const response = await fetchLiveToken(slug);
        if (!response.configured) {
          throw new Error(response.reason);
        }
        token = { ...response, slug };
      }

      if (
        request !== generation ||
        (target && (target.slug !== slug || !matches(token)))
      ) {
        throw new Error(changed);
      }
      target = { slug, room: token.room, url: token.url };
      await room.connect(token.url, token.token);
      if (request !== generation || room.name !== token.room) {
        throw new Error(changed);
      }
    },
    async publishCamera(track: MediaStreamTrack) {
      await room.localParticipant.publishTrack(track, {
        source: Track.Source.Camera,
      });
    },
    async unpublishCamera(track: MediaStreamTrack) {
      await room.localParticipant.unpublishTrack(track);
    },
    async publishMicrophone(track: MediaStreamTrack) {
      await room.localParticipant.publishTrack(track, {
        source: Track.Source.Microphone,
      });
    },
    async unpublishMicrophone(track: MediaStreamTrack) {
      await room.localParticipant.unpublishTrack(track);
    },
    async startScreenShare(track: MediaStreamTrack) {
      await room.localParticipant.publishTrack(track, {
        source: Track.Source.ScreenShare,
      });
    },
    async stopScreenShare(track: MediaStreamTrack) {
      await room.localParticipant.unpublishTrack(track);
    },
    async disconnect() {
      reset();
      await room.disconnect();
    },
  };
}

export type LiveSessionClient = ReturnType<typeof createLiveSessionClient>;
