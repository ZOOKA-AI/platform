import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  checkReturningConnection,
  clearConnectorDraft,
  rememberLastUserMessage,
  savePendingTask,
  supersedePendingTask,
  takePendingTask,
} from "@/lib/agent/pending-task";

const chatId = "merge-fixture-chat";
const storage = new Map<string, string>();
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

it("keeps text and send identity distinct from serialized storage", () => {
  rememberLastUserMessage(chatId, "Read only my Gmail", "message-one");
  const first = savePendingTask(chatId, "gmail");
  expect(first).toMatchObject({
    text: "Read only my Gmail",
    requestedProvider: "gmail",
  });
  expect(first?.messageRevision).toEqual(expect.any(String));
  rememberLastUserMessage(chatId, "Read only my Gmail", "message-one");
  expect(savePendingTask(chatId, "gmail")?.messageRevision).toBe(
    first?.messageRevision
  );
  rememberLastUserMessage(chatId, "Read only my Gmail", "message-two");
  expect(savePendingTask(chatId, "gmail")?.messageRevision).not.toBe(
    first?.messageRevision
  );
});

it.each(["send", "retry", "file-only", "private-source"] as const)(
  "a slow successful probe cannot resume a request after %s supersedes it",
  async (reason) => {
    let finish: ((response: Response) => void) | undefined;
    const fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        })
    );
    vi.stubGlobal("fetch", fetch);
    rememberLastUserMessage(chatId, "Read my Gmail", "first");
    savePendingTask(chatId, "gmail");
    const checking = checkReturningConnection(chatId, "google_drive");
    if (reason === "retry") {
      supersedePendingTask(chatId);
    } else if (reason === "private-source") {
      clearConnectorDraft(chatId);
    } else {
      rememberLastUserMessage(
        chatId,
        reason === "file-only" ? "" : "Read my Gmail",
        "second"
      );
    }
    if (!finish) {
      throw new Error("Probe did not start");
    }
    finish(Response.json({ providerId: "gmail", state: "VERIFIED", ok: true }));
    expect(await checking).toMatchObject({ verified: true, task: null });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]).toEqual(expect.any(Array));
    if (reason === "file-only") {
      expect(savePendingTask(chatId, "gmail")).toBeNull();
    }
  }
);

it("a failed probe cannot restore an old task over a newer consent flow", async () => {
  let finish: ((response: Response) => void) | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        })
    )
  );
  rememberLastUserMessage(chatId, "Old request", "old");
  savePendingTask(chatId, "gmail");
  const checking = checkReturningConnection(chatId, "google_drive");
  rememberLastUserMessage(chatId, "New request", "new");
  savePendingTask(chatId, "github");
  if (!finish) {
    throw new Error("Probe did not start");
  }
  finish(
    Response.json(
      { providerId: "gmail", state: "AUTH_EXPIRED", ok: false },
      { status: 401 }
    )
  );
  expect(await checking).toMatchObject({ verified: false, task: null });
  expect(takePendingTask(chatId, "github")).toMatchObject({
    text: "New request",
  });
});

it("a claimed Google product still requires its own verified live result", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      Response.json({ providerId: "google_drive", state: "VERIFIED", ok: true })
    );
  vi.stubGlobal("fetch", fetch);
  rememberLastUserMessage(chatId, "Read Gmail", "request");
  savePendingTask(chatId, "gmail");
  expect(
    await checkReturningConnection(chatId, "google_drive", "gmail")
  ).toMatchObject({ verified: false, task: null, provider: "gmail" });
  expect(fetch).toHaveBeenCalledWith(
    "/api/integrations/gmail/probe",
    expect.objectContaining({ method: "POST" })
  );
});

it("discards old storage records with no send identity without replay", () => {
  storage.set(`zooka:last-message:${chatId}`, "legacy plain text");
  expect(savePendingTask(chatId, "github")).toBeNull();
  storage.set(
    `zooka:pending-task:${chatId}`,
    JSON.stringify({
      chatId,
      provider: "github",
      text: "legacy",
      at: Date.now(),
    })
  );
  expect(takePendingTask(chatId, "github")).toBeNull();
});
