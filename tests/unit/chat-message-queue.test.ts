import assert from "node:assert/strict";
import { test } from "vitest";
import {
  type QueuedMessage,
  queuedMessageParts,
  takeNextQueued,
} from "@/lib/chat/message-queue";

const a: QueuedMessage = { id: "1", text: "first", attachments: [] };
const b: QueuedMessage = {
  id: "2",
  text: "",
  attachments: [
    { url: "https://x.invalid/i.png", name: "i.png", contentType: "image/png" },
  ],
};

test("nothing leaves while a reply is running or after a failure", () => {
  for (const status of ["submitted", "streaming", "error"] as const) {
    assert.equal(takeNextQueued(status, [a, b], false), null);
  }
});

test("one message leaves at a time, in order, once the chat is idle", () => {
  const first = takeNextQueued("ready", [a, b], false);
  assert.equal(first?.next.id, "1");
  assert.deepEqual(
    first?.rest.map((m) => m.id),
    ["2"]
  );
  assert.equal(takeNextQueued("ready", first?.rest ?? [], false)?.next.id, "2");
  assert.equal(takeNextQueued("ready", [], false), null);
});

test("a stopped reply holds the queue", () => {
  assert.equal(takeNextQueued("ready", [a], true), null);
});

test("an image-only queued message sends the image and no empty text", () => {
  assert.deepEqual(queuedMessageParts(b), [
    {
      type: "file",
      url: "https://x.invalid/i.png",
      name: "i.png",
      mediaType: "image/png",
    },
  ]);
  assert.deepEqual(queuedMessageParts(a), [{ type: "text", text: "first" }]);
});
