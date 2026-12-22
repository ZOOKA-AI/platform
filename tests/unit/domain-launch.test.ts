import { expect, test, vi } from "vitest";
import { launchRegistration } from "@/lib/domains/launch";

const domain = "example.com";
const deployed = { code: "SUBMITTED", state: { version: 4 } };
const online = { code: "ONLINE" };
const start = (send: Parameters<typeof launchRegistration>[3]) =>
  launchRegistration("site", domain, 1, send, vi.fn(), async () => undefined);
test("polls readiness, DNS and TLS without replaying writes or billing", async () => {
  const send = vi.fn();
  for (const data of [
    deployed,
    { code: "NOT_READY" },
    online,
    { code: "DNS_SUBMITTED" },
    { code: "DNS_PENDING" },
    { domain, verified: true },
    { code: "TLS_PENDING", domain },
    { code: "TLS_PENDING" },
    { ...online, verifiedUrl: "https://example.com" },
  ]) {
    send.mockResolvedValueOnce(data);
  }
  expect(await start(send)).toBe("https://example.com");
  expect(send.mock.calls.map(([r]) => r.command?.action ?? r.action)).toEqual([
    "DEPLOY",
    "VERIFY",
    "VERIFY",
    "INITIALIZE_DNS",
    "LINK",
    "LINK",
    "ROUTE",
    "VERIFY",
    "VERIFY",
  ]);
});
test("does not retry an unconfirmed DNS change", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(deployed)
    .mockResolvedValueOnce(online)
    .mockResolvedValueOnce({ code: "DNS_UNCONFIRMED" });
  await expect(start(send)).rejects.toThrow("DNS");
  expect(send).toHaveBeenCalledTimes(3);
});
