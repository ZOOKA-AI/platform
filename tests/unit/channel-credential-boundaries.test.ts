import { describe, expect, it, vi } from "vitest";

import { parseChannelCredentials } from "@/lib/agent/channels/providers";
import { sendChannelMessage } from "@/lib/agent/channels/send";

/**
 * A channel credential is data, never part of an API path (#538 review follow-up). A Telegram
 * token cannot pick the Bot API method, and a WhatsApp phone number id cannot pick another Graph
 * object, whether the credential came through the parser or was built by a caller.
 */

const TOKEN = "123456789:AAH-synthetic_token";

describe("parseChannelCredentials", () => {
  it.each([
    `${TOKEN}/deleteWebhook#`,
    `${TOKEN}/../getMe`,
    `${TOKEN}?x=1`,
    "not-a-bot-token",
    "0:abc",
  ])("refuses a Telegram token that is not a BotFather token: %s", (token) => {
    expect(
      parseChannelCredentials("telegram", JSON.stringify({ token }))
    ).toBeNull();
  });

  it("accepts a BotFather token", () => {
    expect(
      parseChannelCredentials("telegram", JSON.stringify({ token: TOKEN }))
    ).toMatchObject({ token: TOKEN });
  });

  it.each(["../123456", "123456/messages", "12a456", "123456?x", "-1"])(
    "refuses a WhatsApp phone number id that is not numeric: %s",
    (phoneNumberId) => {
      expect(
        parseChannelCredentials(
          "whatsapp",
          JSON.stringify({ token: "synthetic", phoneNumberId })
        )
      ).toBeNull();
    }
  );

  it("accepts a numeric WhatsApp phone number id", () => {
    expect(
      parseChannelCredentials(
        "whatsapp",
        JSON.stringify({ token: "synthetic", phoneNumberId: "109876543210" })
      )
    ).toMatchObject({ phoneNumberId: "109876543210" });
  });
});

describe("sendChannelMessage checks again before building a URL", () => {
  it("does not call Telegram with a token that would change the method", async () => {
    const fetchImpl = vi.fn();
    const result = await sendChannelMessage({
      provider: "telegram",
      credentials: { token: `${TOKEN}/deleteWebhook#` },
      externalId: "1",
      text: "hi",
      fetchImpl,
    });
    expect(result).toMatchObject({
      ok: false,
      error: "invalid_telegram_token",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not call WhatsApp with an id that would change the Graph object", async () => {
    const fetchImpl = vi.fn();
    const result = await sendChannelMessage({
      provider: "whatsapp",
      credentials: { token: "synthetic", phoneNumberId: "../123456" },
      externalId: "1",
      text: "hi",
      fetchImpl,
    });
    expect(result).toMatchObject({
      ok: false,
      error: "invalid_phone_number_id",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends to the fixed method for a valid token", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await sendChannelMessage({
      provider: "telegram",
      credentials: { token: TOKEN },
      externalId: "1",
      text: "hi",
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      `https://api.telegram.org/bot${TOKEN}/sendMessage`,
      expect.anything()
    );
  });
});
