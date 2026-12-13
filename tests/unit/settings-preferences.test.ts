import { describe, expect, it } from "vitest";
import { delivery, receipt } from "@/lib/settings/events";
import { alertKey, profile, profileKey } from "@/lib/settings/preferences";

describe("settings", () => {
  it("keeps local controls per account", () => {
    expect(new Set([alertKey("a"), alertKey("b"), profileKey("a"), profileKey("b")]).size).toBe(4);
  });
  it("rejects broken profiles and external images", () => {
    for (const raw of ["{", "null", '{"name":"X","photo":"https://example.com"}']) {
      expect(profile(raw)).toEqual(profile(null));
    }
    expect(profile('{"name":"اسم","photo":""}').name).toBe("اسم");
  });
  const input = { id: "e1043584-e776-44ac-8121-0e4f13f3ab62", event: "job.completed" };
  it("accepts a closed set of events without caller scope", () => {
    expect(delivery.parse(input)).toEqual(input);
    expect(delivery.safeParse({ ...input, organizationId: "other" }).success).toBe(false);
    expect(delivery.safeParse({ ...input, event: "run" }).success).toBe(false);
  });
  it("deduplicates within workspace and fails closed", () => {
    const data = delivery.parse(input);
    const a = receipt("one", data);
    expect(a.failClosed).toBe(true);
    expect(a.externalId).not.toBe(receipt("two", data).externalId);
    expect(a.externalId).toBe(receipt("one", { ...data, id: data.id.toUpperCase() }).externalId);
  });
});
