import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Preference } from "@/components/settings/personal";
import { delivery, receipt } from "@/lib/settings/events";
import { alertKey } from "@/lib/settings/preferences";

vi.mock("@/lib/settings/profile-action", () => ({
  loadProfile: vi.fn(),
  writeProfile: vi.fn(),
}));

describe("settings", () => {
  it.each([
    [false, false, "Chat tab alerts"],
    [false, true, "Optional analytics"],
    [true, false, "تنبيهات تبويب المحادثة"],
    [true, true, "التحليلات الاختيارية"],
  ] as const)(
    "names each preference group (ar=%s, analytics=%s)",
    (ar, analytics, label) => {
      const html = renderToStaticMarkup(
        createElement(Preference, { ar, analytics, id: "a" })
      );
      expect(html).toContain("<fieldset");
      expect(html).toContain(`>${label}</legend>`);
      expect(html.match(/aria-pressed="false"/g)).toHaveLength(2);
      expect(html).toContain(ar ? ">تفعيل</button>" : ">Enable</button>");
      expect(html).toContain(ar ? ">إيقاف</button>" : ">Disable</button>");
    }
  );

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
