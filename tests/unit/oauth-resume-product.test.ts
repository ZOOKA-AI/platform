import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkReturningConnection, rememberLastUserMessage, savePendingTask, takePendingTask, restorePendingTask, supersedePendingTask, PENDING_TASK_MAX_AGE_MS } from "@/lib/agent/pending-task";

const storage = new Map<string, string>();
const chatId = "chat-1";
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } });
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
    restorePendingTask(task!);
    expect(takePendingTask(chatId, "google_drive", now + 2)?.requestedProvider).toBe(product);
  },
);

it("never auto-resumes a legacy Google task whose original product is unknown", () => {
  const legacy = { chatId, provider: "google_drive", text: "my task", at: 100 };
  storage.set("zooka:pending-task:" + chatId, JSON.stringify(legacy));
  expect(takePendingTask(chatId, "google_drive", 101)).toBeNull();
});

it.each([undefined, "github"])("rejects an unknown or mismatched requested product even with a valid message revision (%s)", (requestedProvider) => {
  rememberLastUserMessage(chatId, "my task", "message-1");
  const task = savePendingTask(chatId, "gmail", 100);
  storage.set("zooka:pending-task:" + chatId, JSON.stringify({ ...task, requestedProvider }));
  expect(takePendingTask(chatId, "google_drive", 101)).toBeNull();
});

it.each(["github", "gmail"])("does not replay a legacy %s task without a message revision", (product) => {
  rememberLastUserMessage(chatId, "my task", "message-1");
  const provider = product === "gmail" ? "google_drive" : product;
  const legacy = { chatId, provider, requestedProvider: product, text: "my task", at: 100 };
  storage.set("zooka:pending-task:" + chatId, JSON.stringify(legacy));
  expect(takePendingTask(chatId, provider, 101)).toBeNull();
});

it("requires a newly remembered message instead of inventing a revision for legacy plain text", () => {
  storage.set("zooka:last-message:" + chatId, "my task");
  expect(savePendingTask(chatId, "gmail")).toBeNull();
  rememberLastUserMessage(chatId, "my task", "message-1");
  expect(savePendingTask(chatId, "gmail")).toMatchObject({ text: "my task", requestedProvider: "gmail" });
});

it.each(["gmail", "google_calendar"])("resumes only after a verified read of %s", async (product) => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ providerId: "google_drive", ok: true, state: "VERIFIED" }))
    .mockResolvedValueOnce(Response.json({ providerId: product, ok: false, state: "PERMISSION_DENIED", httpStatus: 403 }, { status: 502 }))
    .mockResolvedValueOnce(Response.json({ providerId: product, ok: true, state: "VERIFIED", httpStatus: 200 }));
  vi.stubGlobal("fetch", fetcher);
  rememberLastUserMessage(chatId, "my task");
  savePendingTask(chatId, product);
  const check = () => checkReturningConnection(chatId, "google_drive");
  expect(await check()).toMatchObject({ verified: false, provider: product, task: null });
  expect(await check()).toMatchObject({ verified: false, state: "PERMISSION_DENIED", task: null });
  expect(await check()).toMatchObject({ verified: true, task: { text: "my task", requestedProvider: product } });
  for (const [url, init] of fetcher.mock.calls) {
    expect(url).toBe(`/api/integrations/${product}/probe`);
    expect(init.method).toBe("POST");
  }
  expect(takePendingTask(chatId, "google_drive")).toBeNull();
});

it.each([
  { status: 502, result: { providerId: "gmail", ok: true, state: "VERIFIED" } },
  { status: 200, result: { providerId: "gmail", ok: false, state: "VERIFIED" } },
  { status: 200, result: { providerId: "gmail", ok: "true", state: "VERIFIED" } },
  { status: 200, result: { ok: true, state: "VERIFIED" } },
])("does not resume from VERIFIED without a successful matching probe: %j", async ({ status, result }) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(result, { status })));
  rememberLastUserMessage(chatId, "read my Gmail");
  savePendingTask(chatId, "gmail");
  expect(await checkReturningConnection(chatId, "google_drive")).toMatchObject({
    verified: false, provider: "gmail", task: null,
  });
  expect(takePendingTask(chatId, "google_drive")).toMatchObject({
    requestedProvider: "gmail", text: "read my Gmail",
  });
});

it("retains the original task when the product check cannot return readable JSON", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("unavailable")));
  rememberLastUserMessage(chatId, "read my calendar");
  savePendingTask(chatId, "google_calendar");
  expect(await checkReturningConnection(chatId, "google_drive")).toMatchObject({
    verified: false, provider: "google_calendar", task: null,
  });
  expect(takePendingTask(chatId, "google_drive")?.requestedProvider).toBe("google_calendar");
});

it.each([
  { at: undefined, text: "task" }, { at: "100", text: "task" },
  { at: 102, text: "task" }, { at: 100, text: "   " }, { at: 100, text: null },
])("does not resend an invalid saved task", (fields) => {
  storage.set("zooka:pending-task:" + chatId, JSON.stringify({ chatId, provider: "github", ...fields }));
  expect(takePendingTask(chatId, "github", 101)).toBeNull();
});

it("a failed probe cannot replace a newer task saved in the same chat", () => {
  rememberLastUserMessage(chatId, "first");
  savePendingTask(chatId, "gmail", 100);
  const first = takePendingTask(chatId, "google_drive", 101);
  rememberLastUserMessage(chatId, "second");
  savePendingTask(chatId, "github", 102);
  restorePendingTask(first!);
  expect(takePendingTask(chatId, "github", 103)?.text).toBe("second");
});

it.each(["null", "[]", "{"])("ignores a malformed stored task", (raw) => {
  storage.set("zooka:pending-task:" + chatId, raw);
  expect(takePendingTask(chatId, "google_drive", 100)).toBeNull();
});

it("does not resend an older request when a newer connection task was saved during a successful probe", async () => {
  let resolveProbe!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => {
    resolveProbe = resolve;
  })));
  rememberLastUserMessage(chatId, "first request");
  savePendingTask(chatId, "gmail");
  const checking = checkReturningConnection(chatId, "google_drive");
  rememberLastUserMessage(chatId, "newer request");
  savePendingTask(chatId, "github");
  resolveProbe(Response.json({ providerId: "gmail", ok: true, state: "VERIFIED", httpStatus: 200 }));
  expect(await checking).toMatchObject({ verified: true, provider: "gmail", task: null });
  expect(takePendingTask(chatId, "github")?.text).toBe("newer request");
});

it.each(["message changed", "expired", "storage unavailable"])("retains verification without auto-resending when the request is no longer current: %s", async (change) => {
  let resolveProbe!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => {
    resolveProbe = resolve;
  })));
  rememberLastUserMessage(chatId, "original request");
  savePendingTask(chatId, "gmail");
  const checking = checkReturningConnection(chatId, "google_drive");
  const clock = vi.spyOn(Date, "now");
  try {
    if (change === "message changed") {
      rememberLastUserMessage(chatId, "new user message");
    }
    if (change === "expired") {
      clock.mockReturnValue(Date.now() + PENDING_TASK_MAX_AGE_MS + 1);
    }
    if (change === "storage unavailable") {
      vi.stubGlobal("window", { get localStorage() { throw new Error("storage denied"); } });
    }
    resolveProbe(Response.json({ providerId: "gmail", ok: true, state: "VERIFIED", httpStatus: 200 }));
    expect(await checking).toMatchObject({ verified: true, provider: "gmail", task: null });
  } finally {
    clock.mockRestore();
  }
});

it.each(["new message id", "no message id"])(
  "does not replay an old request after a newer identical message during a delayed probe (%s)",
  async (identity) => {
    let resolveProbe!: (response: Response) => void;
    const fetcher = vi.fn(() => new Promise<Response>((resolve) => { resolveProbe = resolve; }));
    vi.stubGlobal("fetch", fetcher);
    rememberLastUserMessage(chatId, "Read my Gmail", identity === "new message id" ? "message-1" : undefined);
    savePendingTask(chatId, "gmail");
    const checking = checkReturningConnection(chatId, "google_drive");
    rememberLastUserMessage(chatId, "Read my Gmail", identity === "new message id" ? "message-2" : undefined);
    resolveProbe(Response.json({ providerId: "gmail", ok: true, state: "VERIFIED" }));
    expect(await checking).toMatchObject({ verified: true, provider: "gmail", task: null });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith("/api/integrations/gmail/probe", {
      method: "POST", cache: "no-store",
    });
  }
);

it("still resumes when the same message identity and text are saved again during the probe", async () => {
  let resolveProbe!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { resolveProbe = resolve; })));
  rememberLastUserMessage(chatId, "Read my Gmail", "message-1");
  const task = savePendingTask(chatId, "gmail");
  const checking = checkReturningConnection(chatId, "google_drive");
  rememberLastUserMessage(chatId, "Read my Gmail", "message-1");
  resolveProbe(Response.json({ providerId: "gmail", ok: true, state: "VERIFIED" }));
  expect(await checking).toMatchObject({ verified: true, provider: "gmail", task });
});

it("does not replay after an edit returns to the original text with the same message identity", async () => {
  let resolveProbe!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { resolveProbe = resolve; })));
  rememberLastUserMessage(chatId, "Read my Gmail", "message-1");
  savePendingTask(chatId, "gmail");
  const checking = checkReturningConnection(chatId, "google_drive");
  rememberLastUserMessage(chatId, "Read my Drive", "message-1");
  rememberLastUserMessage(chatId, "Read my Gmail", "message-1");
  resolveProbe(Response.json({ providerId: "gmail", ok: true, state: "VERIFIED" }));
  expect(await checking).toMatchObject({ verified: true, provider: "gmail", task: null });
});

it.each(["explicit identical send", "retry", "file-only send"])(
  "an explicit user action invalidates a request already being verified (%s)",
  async (action) => {
    let resolveProbe!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { resolveProbe = resolve; })));
    rememberLastUserMessage(chatId, "Read my Gmail", "message-1");
    savePendingTask(chatId, "gmail");
    const checking = checkReturningConnection(chatId, "google_drive");
    supersedePendingTask(chatId);
    if (action === "explicit identical send") rememberLastUserMessage(chatId, "Read my Gmail", "message-1");
    if (action === "file-only send") rememberLastUserMessage(chatId, "", "file-message");
    resolveProbe(Response.json({ providerId: "gmail", ok: true, state: "VERIFIED" }));
    expect(await checking).toMatchObject({ verified: true, provider: "gmail", task: null });
    const next = savePendingTask(chatId, "gmail");
    if (action === "file-only send") expect(next).toBeNull();
    else expect(next?.text).toBe("Read my Gmail");
  },
);

it("an older failed probe cannot restore its task after a newer task is already being verified", async () => {
  const probes: Array<(response: Response) => void> = [];
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { probes.push(resolve); })));
  rememberLastUserMessage(chatId, "old Gmail request", "message-a");
  savePendingTask(chatId, "gmail");
  const oldCheck = checkReturningConnection(chatId, "google_drive");
  rememberLastUserMessage(chatId, "new GitHub request", "message-b");
  const newerTask = savePendingTask(chatId, "github");
  const newCheck = checkReturningConnection(chatId, "github");

  probes[0](Response.json({ providerId: "gmail", ok: false, state: "AUTH_EXPIRED" }));
  expect(await oldCheck).toMatchObject({ verified: false, task: null });
  probes[1](Response.json({ providerId: "github", ok: true, state: "VERIFIED" }));
  expect(await newCheck).toMatchObject({ verified: true, provider: "github", task: newerTask });
  expect(storage.has("zooka:pending-task:" + chatId)).toBe(false);
});
