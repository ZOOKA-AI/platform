import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  checkReturningConnection,
  clearConnectorDraft,
  rememberLastUserMessage,
  restorePendingTask,
  savePendingTask,
  takePendingTask,
} from "@/lib/agent/pending-task";
import { requireTestFixture } from "./require-test-fixture";

const storage = new Map<string, string>();
const chatId = "chat-1";
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

it.each(["gmail", "google_calendar", "google_drive"])(
  "the shared Google callback retains the requested %s product even after a failed check",
  (product) => {
    const now = Date.now();
    rememberLastUserMessage(chatId, "my task");
    savePendingTask(chatId, product, now);
    expect(takePendingTask(chatId, "github", now + 1)).toBeNull();
    const task = takePendingTask(chatId, "google_drive", now + 1);
    expect(task?.requestedProvider).toBe(product);
    restorePendingTask(requireTestFixture(task));
    expect(
      takePendingTask(chatId, "google_drive", 102)?.requestedProvider
    ).toBe(product);
  }
);

it("never auto-resumes a legacy Google task whose original product is unknown", () => {
  const legacy = { chatId, provider: "google_drive", text: "my task", at: 100 };
  storage.set(`zooka:pending-task:${chatId}`, JSON.stringify(legacy));
  expect(takePendingTask(chatId, "google_drive", 101)).toBeNull();
});

it("can still resume a legacy single-product task", () => {
  const legacy = { chatId, provider: "github", text: "my task", at: 100 };
  storage.set(`zooka:pending-task:${chatId}`, JSON.stringify(legacy));
  expect(takePendingTask(chatId, "github", 101)?.requestedProvider).toBe(
    "github"
  );
});

it.each(["gmail", "google_calendar"])(
  "resumes only after a verified read of %s",
  async (product) => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          providerId: "google_drive",
          ok: true,
          state: "VERIFIED",
        })
      )
      .mockResolvedValueOnce(
        Response.json(
          {
            providerId: product,
            ok: false,
            state: "PERMISSION_DENIED",
            httpStatus: 403,
          },
          { status: 502 }
        )
      )
      .mockResolvedValueOnce(
        Response.json({
          providerId: product,
          ok: true,
          state: "VERIFIED",
          httpStatus: 200,
        })
      );
    vi.stubGlobal("fetch", fetcher);
    rememberLastUserMessage(chatId, "my task");
    savePendingTask(chatId, product);
    const check = () => checkReturningConnection(chatId, "google_drive");
    expect(await check()).toMatchObject({
      verified: false,
      provider: product,
      task: null,
    });
    expect(await check()).toMatchObject({
      verified: false,
      state: "PERMISSION_DENIED",
      task: null,
    });
    expect(await check()).toMatchObject({
      verified: true,
      task: { text: "my task", requestedProvider: product },
    });
    for (const [url, init] of fetcher.mock.calls) {
      expect(url).toBe(`/api/integrations/${product}/probe`);
      expect(init.method).toBe("POST");
    }
    expect(takePendingTask(chatId, "google_drive")).toBeNull();
  }
);

it.each([
  { at: undefined, text: "task" },
  { at: "100", text: "task" },
  { at: 102, text: "task" },
  { at: 100, text: "   " },
  { at: 100, text: null },
])("does not resend an invalid saved task", (fields) => {
  storage.set(
    `zooka:pending-task:${chatId}`,
    JSON.stringify({ chatId, provider: "github", ...fields })
  );
  expect(takePendingTask(chatId, "github", 101)).toBeNull();
});

it("a failed probe cannot replace a newer task saved in the same chat", () => {
  rememberLastUserMessage(chatId, "first");
  savePendingTask(chatId, "gmail", 100);
  const first = takePendingTask(chatId, "google_drive", 101);
  rememberLastUserMessage(chatId, "second");
  savePendingTask(chatId, "github", 102);
  restorePendingTask(requireTestFixture(first));
  expect(takePendingTask(chatId, "github", 103)?.text).toBe("second");
});

it.each(["null", "[]", "{"])("ignores a malformed stored task", (raw) => {
  storage.set(`zooka:pending-task:${chatId}`, raw);
  expect(takePendingTask(chatId, "google_drive", 100)).toBeNull();
});

it("does not resume a previous task after a private code turn", () => {
  rememberLastUserMessage(chatId, "previous message");
  expect(savePendingTask(chatId, "github", 100)).not.toBeNull();
  rememberLastUserMessage("unrelated", "keep it");
  clearConnectorDraft(chatId);
  expect(savePendingTask(chatId, "github", 101)).toBeNull();
  expect(takePendingTask(chatId, "github", 101)).toBeNull();
  expect(savePendingTask("unrelated", "github", 101)?.text).toBe("keep it");
});
