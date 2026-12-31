import { expect, it } from "vitest";
import { acceptsBrowserAction } from "@/lib/browser/session-request";
import { browserAction, lastBrowserTask } from "@/lib/browser/task-view";

const first = "10000000-1111-4111-8111-111111111111";
const second = "20000000-1111-4111-8111-111111111111";
function part(sessionId: string) {
  return {
    type: "tool-browserNavigate",
    state: "output-available",
    output: { ok: true, sessionId },
  };
}

it("selects one latest real browser result without treating text or pending approval as a session", () => {
  const message = { role: "assistant", id: "a", parts: [part(first)] };
  const newer = { role: "assistant", id: "b", parts: [part(second)] };
  expect(lastBrowserTask([message, newer])).toEqual({
    messageId: "b",
    sessionId: second,
  });
  expect(lastBrowserTask([message, { ...newer, role: "user" }])).toEqual({
    messageId: "a",
    sessionId: first,
  });
  for (const bad of [
    part("../other"),
    { ...part(second), type: "tool-runCode" },
    { ...part(second), state: "approval-requested" },
    { ...part(second), output: { ok: false, sessionId: second } },
  ]) {
    expect(lastBrowserTask([{ ...newer, parts: [bad] }])).toBeNull();
  }
  expect(browserAction("tool-browserRead", "ar")).toBe("قراءة الصفحة");
  expect(browserAction("tool-browserRead", "en")).toBe("Read page");
  expect(browserAction("tool-constructor", "ar")).toBeNull();
});

it("only accepts same-origin JSON browser actions from web clients", () => {
  const action = (site: string, type: string) =>
    acceptsBrowserAction(
      new Request("https://example.test", {
        method: "POST",
        headers: { "sec-fetch-site": site, "content-type": type },
      })
    );
  expect(action("same-origin", "application/json; charset=utf-8")).toBe(true);
  expect(action("same-origin", "text/plain")).toBe(false);
  expect(action("same-site", "application/json")).toBe(false);
  expect(action("cross-site", "application/json")).toBe(false);
});
