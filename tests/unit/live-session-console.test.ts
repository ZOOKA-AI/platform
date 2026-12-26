import type { Participant } from "livekit-client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";

const liveKit = vi.hoisted(() => ({
  connect: vi.fn(),
  disconnect: vi.fn(),
}));

vi.mock("livekit-client", () => ({
  ConnectionState: { Disconnected: "disconnected", Connected: "connected" },
  Room: class {
    name = "personal";
    state = "disconnected";
    localParticipant = {};
    remoteParticipants = new Map();
    on = vi.fn();
    off = vi.fn();
    async connect(url: string, token: string) {
      await liveKit.connect(url, token);
      this.state = "connected";
    }
    async disconnect() {
      this.state = "disconnected";
      await liveKit.disconnect();
    }
  },
  RoomEvent: {
    ParticipantConnected: "participantConnected",
    ParticipantDisconnected: "participantDisconnected",
    TrackSubscribed: "trackSubscribed",
    TrackUnsubscribed: "trackUnsubscribed",
    TrackMuted: "trackMuted",
    TrackUnmuted: "trackUnmuted",
    LocalTrackUnpublished: "localTrackUnpublished",
    ConnectionStateChanged: "connectionStateChanged",
    Disconnected: "disconnected",
  },
  Track: {
    Kind: { Audio: "audio", Video: "video" },
    Source: {
      Camera: "camera",
      Microphone: "microphone",
      ScreenShare: "screen_share",
    },
  },
}));

import {
  LiveSessionStatus,
  ParticipantTile,
} from "@/components/live-session-console";
import { createLiveSessionClient, fetchLiveToken } from "@/lib/live/client";
import {
  createNativeScreenSession,
  type NativePort,
} from "@/lib/live/native-bridge";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("live session console availability", () => {
  test("shows the feature as unavailable when the token route is not configured", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { configured: false, reason: "live_not_configured" },
          { status: 503 }
        )
      );
    vi.stubGlobal("fetch", fetch);

    const availability = await fetchLiveToken("session-123");
    const html = renderToStaticMarkup(
      createElement(LiveSessionStatus, {
        availability: availability.configured
          ? { status: "ready" as const }
          : { status: "unavailable" as const, reason: availability.reason },
        lang: "en",
        onJoin: vi.fn(),
      })
    );

    expect(fetch).toHaveBeenCalledWith(
      "/api/live/token",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ slug: "session-123" }),
      })
    );
    expect(html).toContain(
      "Live sessions are unavailable: LiveKit is not configured."
    );
    expect(html).not.toContain("Join session");
  });

  test("renders a join control after a successful token response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          configured: true,
          transport: "livekit",
          url: "wss://live.example.test",
          room: "server-derived-room",
          token: "server-issued-token",
          expiresAt: 1_900_000_000,
        })
      )
    );

    const availability = await fetchLiveToken("session-123");
    const html = renderToStaticMarkup(
      createElement(LiveSessionStatus, {
        availability: availability.configured
          ? { status: "ready" }
          : { status: "idle" },
        lang: "en",
        onJoin: vi.fn(),
      })
    );

    expect(html).toContain("<button");
    expect(html).toContain("Join session");
  });

  test("renders camera and screen-share tracks as separate remote videos", () => {
    const participant = {
      name: "Ada",
      identity: "ada-identity",
      trackPublications: new Map([
        ["camera", { kind: "video", track: { sid: "camera-track" } }],
        ["screen", { kind: "video", track: { sid: "screen-track" } }],
      ]),
    } as unknown as Participant;

    const html = renderToStaticMarkup(
      createElement(ParticipantTile, { participant })
    );

    expect(html.match(/<video/g)).toHaveLength(2);
    expect(html).toContain("Ada");
  });

  test("renders the connection error text", async () => {
    liveKit.connect.mockRejectedValueOnce(
      new Error("WebSocket connection was refused.")
    );
    liveKit.disconnect.mockResolvedValue(undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          configured: true,
          transport: "livekit",
          url: "wss://live.example.test",
          room: "server-derived-room",
          token: "server-issued-token",
          expiresAt: 1_900_000_000,
        })
      )
    );

    const client = createLiveSessionClient();
    await client.prepare("session-123");
    const availability = await client.connect("session-123").then(
      () => ({ status: "ready" as const }),
      (error: unknown) => ({
        status: "error" as const,
        message: error instanceof Error ? error.message : String(error),
      })
    );

    const html = renderToStaticMarkup(
      createElement(LiveSessionStatus, {
        availability,
        lang: "en",
        onJoin: vi.fn(),
      })
    );

    expect(liveKit.connect).toHaveBeenCalledWith(
      "wss://live.example.test",
      "server-issued-token"
    );
    expect(html).toContain("WebSocket connection was refused.");
  });
});

describe("native screen destination", () => {
  const slug = "session-123";
  const grant = (
    room: string,
    url = "wss://live.example.test",
    expiresAt = 2_000_000_000
  ) =>
    Response.json({
      configured: true,
      room,
      url,
      token: "fixture",
      expiresAt,
    });

  test.each([
    ["workspace", "wss://live.example.test"],
    ["personal", "wss://other.example.test"],
    ["", "wss://live.example.test"],
  ])(
    "blocks a changed or missing room before posting to Android (%s, %s)",
    async (room, url) => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValueOnce(grant("personal"))
          .mockResolvedValueOnce(grant(room, url))
      );
      const client = createLiveSessionClient();
      await client.prepare(slug);
      await client.connect(slug);
      const port: NativePort = {
        postMessage: vi.fn(),
        onmessage: null,
      };
      const bridge = createNativeScreenSession(port, vi.fn(), vi.fn());
      port.onmessage?.({
        data: { type: "hello", screen: true, screenDocument: "doc" },
      });
      await expect(
        bridge.start(() => client.nativeScreenTarget(slug))
      ).rejects.toThrow();
      expect(port.postMessage).not.toHaveBeenCalled();
    }
  );

  test("allows a fresh matching grant before and after join", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => grant("personal"))
    );
    const client = createLiveSessionClient();
    await client.prepare(slug);
    await expect(client.nativeScreenTarget(slug)).resolves.toMatchObject({
      room: "personal",
    });
    await client.connect(slug);
    await expect(client.nativeScreenTarget(slug)).resolves.toMatchObject({
      room: "personal",
    });
  });

  test("rejects a late native grant after disconnect and rejoin of the same room", async () => {
    const pending = Promise.withResolvers<Response>();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(grant("personal"))
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce(grant("personal"))
    );
    const client = createLiveSessionClient();
    await client.connect(slug);
    const old = client.nativeScreenTarget(slug);
    await client.disconnect();
    await client.connect(slug);
    pending.resolve(grant("personal"));
    await expect(old).rejects.toThrow(/room changed/i);
  });

  test("ignores a delayed preparation after a newer one for the same slug", async () => {
    const pending = Promise.withResolvers<Response>();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockReturnValueOnce(pending.promise)
        .mockImplementation(async () => grant("personal"))
    );
    const client = createLiveSessionClient();
    const old = client.prepare(slug);
    await client.prepare(slug);
    pending.resolve(grant("workspace"));
    await expect(old).rejects.toThrow(/room changed/i);
    await expect(client.nativeScreenTarget(slug)).resolves.toMatchObject({
      room: "personal",
    });
  });

  test("rejects a room change on expiry before connecting", async () => {
    liveKit.connect.mockClear();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(grant("personal", undefined, 1))
        .mockResolvedValueOnce(grant("workspace"))
    );
    const client = createLiveSessionClient();
    await client.prepare(slug);
    await expect(client.connect(slug)).rejects.toThrow(/room changed/i);
    expect(liveKit.connect).not.toHaveBeenCalled();
  });

  test("checks the actual joined room", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => grant("workspace"))
    );
    const client = createLiveSessionClient();
    await expect(client.connect(slug)).rejects.toThrow(/room changed/i);
    await expect(client.nativeScreenTarget(slug)).rejects.toThrow(
      /room changed/i
    );
  });
});
