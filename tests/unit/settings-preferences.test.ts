import { describe, expect, it } from "vitest";
import { delivery, receipt } from "@/lib/settings/events";
import { alertKey } from "@/lib/settings/preferences";

describe("settings", () => {
  it("keeps local controls per account", () => {
    expect(alertKey("a")).not.toBe(alertKey("b"));
  });
  const input = {
    id: "e1043584-e776-44ac-8121-0e4f13f3ab62",
    event: "job.completed",
  };
  it("accepts a closed set of events without caller scope", () => {
    expect(delivery.parse(input)).toEqual(input);
    expect(
      delivery.safeParse({ ...input, organizationId: "other" }).success
    ).toBe(false);
    expect(delivery.safeParse({ ...input, event: "run" }).success).toBe(false);
  });
  it("deduplicates within workspace and fails closed", () => {
    const data = delivery.parse(input);
    const a = receipt("one", data);
    expect(a.failClosed).toBe(true);
    expect(a.externalId).not.toBe(receipt("two", data).externalId);
    expect(a.externalId).toBe(
      receipt("one", { ...data, id: data.id.toUpperCase() }).externalId
    );
  });
});
