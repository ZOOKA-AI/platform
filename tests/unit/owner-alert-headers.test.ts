import { describe, expect, it } from "vitest";
import { alertWebhookHeaders } from "../../lib/db/write-incident";

describe("owner alert webhook auth header", () => {
  it("adds the configured n8n headerAuth pair", () => {
    expect(
      alertWebhookHeaders({
        ALERT_WEBHOOK_AUTH_HEADER: "X-Zooka-Alert-Key",
        ALERT_WEBHOOK_AUTH_VALUE: " fixture-value ",
      })
    ).toEqual({
      "content-type": "application/json",
      "X-Zooka-Alert-Key": "fixture-value",
    });
  });
  it("sends no auth header when only half is configured", () => {
    expect(alertWebhookHeaders({ ALERT_WEBHOOK_AUTH_HEADER: "X-Key" })).toEqual(
      { "content-type": "application/json" }
    );
    expect(alertWebhookHeaders({ ALERT_WEBHOOK_AUTH_VALUE: "v" })).toEqual({
      "content-type": "application/json",
    });
  });
  it("refuses header injection and invalid names", () => {
    expect(
      alertWebhookHeaders({
        ALERT_WEBHOOK_AUTH_HEADER: "Bad Name",
        ALERT_WEBHOOK_AUTH_VALUE: "v",
      })
    ).toEqual({ "content-type": "application/json" });
    expect(
      alertWebhookHeaders({
        ALERT_WEBHOOK_AUTH_HEADER: "X-Key",
        ALERT_WEBHOOK_AUTH_VALUE: "v\r\nX-Evil: 1",
      })
    ).toEqual({ "content-type": "application/json" });
  });
});
