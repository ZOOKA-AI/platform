import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import { detectMediaSupport, supportNotice } from "@/lib/live/media-support";
import {
  ANDROID_APP_URL,
  createNativeScreenBridge,
  createNativeScreenSession,
  getNativePort,
  type NativePort,
  parseNativeMessage,
} from "@/lib/live/native-bridge";

/**
 * Android browsers cannot capture the screen; the ZOOKA-AI Android app can. The page and the app
 * talk through `window.ZookaNative`, which only exists inside the app on zooka-ai.com.
 */

const androidChrome =
  "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";

function fakePort() {
  const listeners: ((event: { data: unknown }) => void)[] = [];
  const port: NativePort & { emit(data: unknown): void; sent: string[] } = {
    sent: [],
    postMessage(data: string) {
      port.sent.push(data);
    },
    addEventListener(_type, listener) {
      listeners.push(listener);
    },
    removeEventListener(_type, listener) {
      listeners.splice(listeners.indexOf(listener), 1);
    },
    emit(data: unknown) {
      for (const listener of [...listeners]) {
        listener({ data });
      }
    },
  };
  return port;
}

describe("detecting the app", () => {
  test("a normal browser has no bridge", () => {
    assert.equal(getNativePort({}), null);
    assert.equal(getNativePort(undefined), null);
    assert.equal(getNativePort({ ZookaNative: {} }), null);
  });

  test("the app's injected object is recognised", () => {
    const port = fakePort();
    assert.equal(getNativePort({ ZookaNative: port }), port);
  });
});

describe("messages from the app", () => {
  test("exposes device diagnostics only after an explicit native capability", () => {
    assert.deepEqual(parseNativeMessage({ type: "hello", deviceCheck: true }), {
      type: "hello",
      screen: false,
      deviceCheck: true,
    });
    assert.deepEqual(
      parseNativeMessage({ type: "hello", deviceCheck: "true" }),
      { type: "hello", screen: false }
    );
    assert.equal(
      parseNativeMessage({ type: "task:device", details: "private" }),
      null
    );
  });
  test("only known shapes are accepted, from strings or objects", () => {
    assert.deepEqual(
      parseNativeMessage('{"type":"hello","screen":true,"version":"1.0.3"}'),
      {
        type: "hello",
        screen: true,
        version: "1.0.3",
      }
    );
    assert.deepEqual(
      parseNativeMessage({ type: "screen", state: "error", message: "x" }),
      {
        type: "screen",
        state: "error",
        message: "x",
      }
    );
    assert.equal(parseNativeMessage("not json"), null);
    assert.equal(parseNativeMessage({ type: "screen", state: "hijack" }), null);
    assert.equal(parseNativeMessage({ type: "other" }), null);
  });
});

describe("driving the app's screen capture", () => {
  test("hello, start and stop post exactly the protocol the app reads", () => {
    const port = fakePort();
    const bridge = createNativeScreenBridge(port, () => undefined);
    bridge.hello();
    bridge.start("wss://example.livekit.cloud", "fixture", "doc:1");
    bridge.stop("doc:1");
    assert.deepEqual(
      port.sent.map((raw) => JSON.parse(raw)),
      [
        { type: "hello" },
        {
          type: "screen:start",
          url: "wss://example.livekit.cloud",
          token: "fixture",
          requestId: "doc:1",
        },
        { type: "screen:stop", requestId: "doc:1" },
      ]
    );
  });

  test("replies reach the page until it disposes the bridge", () => {
    const port = fakePort();
    const onMessage = vi.fn();
    const bridge = createNativeScreenBridge(port, onMessage);
    port.emit('{"type":"screen","state":"started"}');
    port.emit("garbage");
    bridge.dispose();
    port.emit('{"type":"screen","state":"stopped"}');
    assert.deepEqual(onMessage.mock.calls, [
      [{ type: "screen", state: "started" }],
    ]);
  });

  test("a port with only onmessage works too", () => {
    const sent: string[] = [];
    const port: NativePort = {
      postMessage: (data) => sent.push(data),
      onmessage: null,
    };
    const onMessage = vi.fn();
    const bridge = createNativeScreenBridge(port, onMessage);
    port.onmessage?.({ data: { type: "hello", screen: true } });
    assert.equal(onMessage.mock.calls.length, 1);
    bridge.dispose();
    assert.equal(port.onmessage, null);
  });
});

describe("native screen share lifecycle", () => {
  const target = { url: "wss://room.example.test", token: "fixture" };

  function mount(port = fakePort(), screenDocument = "doc") {
    const state = vi.fn();
    const message = vi.fn();
    const session = createNativeScreenSession(port, message, state);
    port.emit({ type: "hello", screen: true, screenDocument });
    const sent = () => port.sent.map((raw) => JSON.parse(raw));
    const id = (): string => sent().at(-1)?.requestId;
    const reply = (status: string, requestId = id()) =>
      port.emit({ type: "screen", state: status, requestId });
    return { state, message, session, port, sent, id, reply };
  }

  test("older apps without scoped replies cannot request a token", async () => {
    const { port, session, message } = mount();
    port.emit({ type: "hello", screen: true, version: "1.0.3" });
    const load = vi.fn(async () => target);
    await session.start(load);
    assert.equal(load.mock.calls.length, 0);
    assert.equal(message.mock.calls.at(-1)?.[0].screen, false);
    assert.equal(message.mock.calls.at(-1)?.[0].screenDocument, undefined);
    assert.deepEqual(port.sent, []);
  });

  test("only starts once across token lookup, permission and connection", async () => {
    const { session, sent, id, state, reply } = mount();
    const pending = Promise.withResolvers<typeof target>();
    const load = vi.fn(() => pending.promise);
    const first = session.start(load);
    await session.start(load);
    assert.deepEqual(state.mock.calls, [["starting"]]);
    pending.resolve(target);
    await first;
    await session.start(load);
    reply("started");
    reply("started");
    await session.start(load);
    assert.equal(load.mock.calls.length, 1);
    assert.match(id(), /^doc:\d+$/);
    assert.deepEqual(sent(), [
      { type: "screen:start", ...target, requestId: id() },
    ]);
    assert.deepEqual(state.mock.calls, [["starting"], ["active"]]);
  });

  test("late errors cannot disable stop and duplicate stops await the same receipt", async () => {
    const { session, sent, id, state, reply } = mount();
    const load = vi.fn(async () => target);
    await session.start(load);
    const requestId = id();
    reply("started");
    reply("error");
    await session.start(load);
    session.stop();
    session.stop();
    reply("started");
    reply("error");
    assert.equal(load.mock.calls.length, 1);
    assert.deepEqual(sent().slice(1), [{ type: "screen:stop", requestId }]);
    assert.deepEqual(state.mock.calls, [["starting"], ["active"]]);
    reply("stopped");
    reply("started");
    assert.deepEqual(state.mock.calls.at(-1), ["idle"]);
  });

  test("stop invalidates a delayed token even after a new share starts", async () => {
    const { session, sent, id, state, reply } = mount();
    const pending = Promise.withResolvers<typeof target>();
    const first = session.start(() => pending.promise);
    session.stop();
    await session.start(async () => target);
    reply("started");
    pending.resolve({ ...target, token: "stale" });
    await first;
    assert.deepEqual(sent(), [
      { type: "screen:start", ...target, requestId: id() },
    ]);
    assert.deepEqual(state.mock.calls.at(-1), ["active"]);
  });

  test("cancelling a pending permission ignores late started until Android confirms stop", async () => {
    const { session, state, reply, id, sent } = mount();
    await session.start(async () => target);
    const requestId = id();
    session.stop();
    reply("started");
    assert.deepEqual(sent().at(-1), { type: "screen:stop", requestId });
    assert.deepEqual(state.mock.calls, [["starting"]]);
    reply("stopped");
    assert.deepEqual(state.mock.calls.at(-1), ["idle"]);
  });

  test("failed starts and denied permissions allow retry", async () => {
    const { session, state, reply, sent } = mount();
    await assert.rejects(
      session.start(async () => {
        throw new Error("unavailable");
      }),
      /unavailable/
    );
    await session.start(async () => target);
    reply("error");
    await session.start(async () => target);
    reply("stopped");
    assert.equal(sent().length, 2);
    assert.deepEqual(state.mock.calls.at(-1), ["idle"]);
  });

  test("disposal drops stale token failures and late native events", async () => {
    const { port, session, state } = mount();
    const pending = Promise.withResolvers<typeof target>();
    const last = session.start(() => pending.promise);
    session.dispose();
    port.emit({ type: "screen", state: "started" });
    pending.reject(new Error("stale"));
    await last;
    assert.deepEqual(port.sent, []);
    assert.deepEqual(state.mock.calls, [["starting"]]);
  });

  test("changing rooms in one document stops the old capture and isolates replies", async () => {
    const old = mount();
    await old.session.start(async () => target);
    const prior = old.id();
    old.reply("started");
    old.session.dispose();
    assert.deepEqual(old.sent().at(-1), {
      type: "screen:stop",
      requestId: prior,
    });
    const next = mount(old.port);
    await next.session.start(async () => ({ ...target, token: "second-room" }));
    assert.notEqual(next.id(), prior);
    next.port.emit({ type: "screen", state: "started" });
    next.reply("started", prior);
    next.reply("error", prior);
    assert.deepEqual(next.state.mock.calls, [["starting"]]);
    next.reply("started");
    next.reply("stopped", prior);
    assert.deepEqual(next.state.mock.calls, [["starting"], ["active"]]);
  });

  test("a replacement document discards pending loads and prior acknowledgements", async () => {
    const { session, port, state, sent, reply, id } = mount();
    const pending = Promise.withResolvers<typeof target>();
    const first = session.start(() => pending.promise);
    port.emit({ type: "hello", screen: true, screenDocument: "new" });
    pending.resolve(target);
    await first;
    assert.deepEqual(sent(), []);
    await session.start(async () => target);
    assert.match(id(), /^new:/);
    reply("started", id().replace("new:", "doc:"));
    assert.deepEqual(state.mock.calls.at(-1), ["starting"]);
    reply("started");
    port.emit({
      type: "hello",
      screen: true,
      screenDocument: "new",
      deviceCheck: true,
    });
    assert.deepEqual(state.mock.calls.at(-1), ["active"]);
    port.emit({ type: "hello", screen: true, screenDocument: "replacement" });
    assert.deepEqual(state.mock.calls.at(-1), ["idle"]);
  });
});

describe("what the Android notice says", () => {
  const support = detectMediaSupport(
    {
      userAgent: androidChrome,
      mediaDevices: { getUserMedia: async () => ({}) as MediaStream },
    },
    true
  );

  test("in an Android browser it points to the app", () => {
    assert.match(supportNotice(support, "ar") ?? "", /تطبيق ZOOKA-AI لأندرويد/);
    assert.match(supportNotice(support, "en") ?? "", /Android app/);
    assert.match(
      ANDROID_APP_URL,
      /^https:\/\/github\.com\/ZOOKA-AI\/platform\/releases\/download\/android-latest\/zooka-live\.apk$/
    );
  });

  test("inside the app the screen works, so there is nothing to explain", () => {
    assert.equal(supportNotice(support, "ar", { nativeScreen: true }), null);
  });
});
