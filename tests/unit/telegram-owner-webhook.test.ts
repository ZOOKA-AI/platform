import { afterEach, beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  findChannel: vi.fn(),
  getSecret: vi.fn(),
  askAgent: vi.fn(),
  sendMessage: vi.fn(),
  recordMessage: vi.fn(),
}));

vi.mock("next/server", async (load) => ({
  ...(await load<typeof import("next/server")>()),
  after: mocks.after,
}));
vi.mock("@/lib/db/agent-channels", () => ({
  findAgentChannelBySender: mocks.findChannel,
  recordAgentChannelMessage: mocks.recordMessage,
}));
vi.mock("@/lib/db/workspace-secrets", () => ({
  getWorkspaceSecretValue: mocks.getSecret,
}));
vi.mock("@/lib/agent/channels/bridge", () => ({
  askAgentForChannel: mocks.askAgent,
}));
vi.mock("@/lib/agent/channels/send", () => ({
  sendChannelMessage: mocks.sendMessage,
}));

import { POST } from "@/app/api/webhooks/telegram/route";

function update(body: unknown, secret = "fixture-telegram-webhook") {
  return POST(
    new Request("https://preview.invalid/api/webhooks/telegram", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": secret },
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "fixture-telegram-webhook");
  mocks.findChannel.mockResolvedValue({
    id: "channel",
    createdBy: "owner",
    organizationId: "workspace",
    secretName: "bot",
  });
  mocks.getSecret.mockResolvedValue(
    '{"token":"123:fixture","replyLanguage":"ar","ownerTelegramUserId":"1234"}'
  );
  mocks.askAgent.mockResolvedValue({ ok: true, reply: "تم الفحص" });
  mocks.sendMessage.mockResolvedValue({ ok: true });
});

afterEach(() => vi.unstubAllEnvs());

test("routes the linked owner's private Arabic command and sends back the agent reply", async () => {
  expect(
    (
      await update({
        message: {
          chat: { id: 1234, type: "private" },
          from: { id: 1234 },
          text: "افحص الحالة",
        },
      })
    ).status
  ).toBe(200);
  await mocks.after.mock.calls[0][0]();
  expect(mocks.getSecret).toHaveBeenCalledWith("workspace", "bot");
  expect(mocks.askAgent).toHaveBeenCalledWith({
    userId: "owner",
    provider: "telegram",
    senderId: "1234",
    text: "افحص الحالة",
    replyLanguage: "ar",
  });
  expect(mocks.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ externalId: "1234", text: "تم الفحص" })
  );
  expect(mocks.recordMessage).toHaveBeenCalledWith("channel");
});

test("never routes a group or a different sender with owner credentials", async () => {
  for (const [type, id] of [
    ["group", 1234],
    ["private", 9999],
  ] as const) {
    await update({
      message: { chat: { id: 1234, type }, from: { id }, text: "افحص الحالة" },
    });
  }
  for (const [work] of mocks.after.mock.calls) {
    await work();
  }
  expect(mocks.askAgent).not.toHaveBeenCalled();
  expect(mocks.sendMessage).not.toHaveBeenCalled();
});

test("rejects unsigned and malformed requests without dispatching", async () => {
  expect((await update({}, "invalid")).status).toBe(401);
  expect((await update(null)).status).toBe(400);
  expect(
    (await update({ message: { chat: { id: 1234 }, text: 42 } })).status
  ).toBe(200);
  expect(mocks.after).not.toHaveBeenCalled();
});
