import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  verify,
} from "node:crypto";
import {
  afterEach,
  beforeEach,
  describe,
  type ExpectStatic,
  expect,
  it,
  vi,
} from "vitest";
import { GET, POST } from "@/app/api/notifications/push/route";
import {
  issuePushTicket,
  notifyReply,
  pushSettings,
} from "@/lib/notifications/push-server";

const { workspace, send } = vi.hoisted(() => ({
  workspace: vi.fn(),
  send: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: workspace }));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch: send }));

const origin = "https://qa.example.test";
const endpoint =
  "https://fcm.googleapis.com/fcm/send/synthetic_0123456789:abcdefgh";
const subject = "mailto:qa@example.test";
const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const actor = { userId: "", organizationId: "" };
beforeEach(() => {
  vi.resetAllMocks();
  actor.userId = randomUUID();
  actor.organizationId = randomUUID();
  workspace.mockResolvedValue({
    user: { id: actor.userId, type: "regular" },
    organizationId: actor.organizationId,
  });
  vi.stubEnv("ZOOKA_PUSH_ENABLED", "1");
  vi.stubEnv(
    "ZOOKA_PUSH_VAPID_PRIVATE_KEY",
    keys.privateKey.export({ format: "jwk" }).d
  );
  vi.stubEnv("ZOOKA_PUSH_VAPID_SUBJECT", subject);
  vi.stubEnv(
    "WORKSPACE_SECRETS_ENCRYPTION_KEY",
    randomBytes(32).toString("base64")
  );
  send.mockResolvedValue(new Response(null, { status: 201 }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
function request(body: unknown, source = origin, type = "application/json") {
  return new Request(`${origin}/api/notifications/push`, {
    method: "POST",
    headers: { "content-type": type, origin: source },
    body: JSON.stringify(body),
  });
}
async function enroll(expect: ExpectStatic) {
  const config = await GET();
  expect(config.headers.get("cache-control")).toBe("private, no-store");
  const settings = await config.json();
  expect(Object.keys(settings).sort()).toEqual([
    "configured",
    "publicKey",
    "scope",
  ]);
  expect(settings.configured).toBe(true);
  const issued = await POST(request({ scope: settings.scope, endpoint }));
  expect(issued.status).toBe(200);
  const result = await issued.json();
  expect(result.scope).toBe(settings.scope);
  expect(JSON.stringify(result)).not.toContain(endpoint);
  return {
    publicKey: settings.publicKey as string,
    ticket: result.ticket as string,
    expiresAt: result.expiresAt as number,
  };
}

describe("mobile reply notifications", () => {
  it.each([
    ["ZOOKA_PUSH_ENABLED", "0"],
    ["ZOOKA_PUSH_VAPID_PRIVATE_KEY", "bad"],
    ["ZOOKA_PUSH_VAPID_SUBJECT", "bad"],
    ["WORKSPACE_SECRETS_ENCRYPTION_KEY", "bad"],
  ])("fails closed when %s is unavailable", async (name, value) => {
    vi.stubEnv(name, value);
    expect(await (await GET()).json()).toEqual({ configured: false });
    expect((await POST(request({ endpoint }))).status).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });
  it("refuses missing, guest, cross-origin, oversized and stale subscriptions", async () => {
    expect(
      (await POST(request({ endpoint }, "https://other.example"))).status
    ).toBe(403);
    expect(workspace).not.toHaveBeenCalled();
    expect(
      (
        await POST(
          request({ endpoint }, "https://qa.example.test", "text/plain")
        )
      ).status
    ).toBe(415);
    expect((await POST(request({ endpoint: "x".repeat(5000) }))).status).toBe(
      413
    );
    expect((await POST(request({ scope: "stale", endpoint }))).status).toBe(
      409
    );
    for (const value of [null, { user: { id: "guest", type: "guest" } }]) {
      workspace.mockResolvedValue(value);
      expect((await GET()).status).toBe(401);
      expect((await POST(request({ endpoint }))).status).toBe(401);
    }
    expect(send).not.toHaveBeenCalled();
  });
  it("allows only dedicated push service URLs, never an arbitrary domain or path", () => {
    const config = pushSettings(actor);
    if (!config.configured) {
      throw new Error("disabled");
    }
    const test = (url: string) => issuePushTicket(actor, url, config.scope);
    for (const wrong of [
      endpoint.replace("https:", "http:"),
      endpoint.replace(".com/", ".com.attacker.test/"),
      endpoint.replace(".com/", ".com:8000/"),
      endpoint.replace("fcm.googleapis.com", "127.0.0.1"),
      endpoint.replace("fcm/send", "admin"),
      endpoint.replace("//", "//foo@"),
      `${endpoint}?q=1`,
      `${endpoint}#path`,
      `${endpoint}/../api`,
      `${endpoint}\n`,
    ]) {
      expect(test(wrong)).toBeNull();
    }
    for (const url of [
      endpoint,
      "https://web.push.apple.com/synthetic_0123456789",
      "https://updates.push.services.mozilla.com/wpush/v2/synthetic_0123456789",
    ]) {
      expect(test(url)).toBeTruthy();
    }
  });
  it("rejects altered, expired, wrong-workspace and wrong-user tickets before transport", async () => {
    const { ticket, expiresAt } = await enroll(expect);
    const args = { ...actor, messageId: randomUUID(), ticket };
    for (const override of [
      { userId: randomUUID() },
      { organizationId: randomUUID() },
      { ticket: `${ticket}x` },
      { ticket: null },
    ]) {
      expect(await notifyReply({ ...args, ...override })).toBe(false);
    }
    vi.spyOn(Date, "now").mockReturnValue(expiresAt);
    expect(await notifyReply(args)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
  it("signs a short-lived VAPID request to the exact origin without a payload, once per reply", async () => {
    const { ticket, publicKey } = await enroll(expect);
    const args = { ...actor, messageId: randomUUID(), ticket };
    expect(await Promise.all([notifyReply(args), notifyReply(args)])).toEqual([
      true,
      false,
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init, options] = send.mock.calls[0];
    expect(url).toBe(endpoint);
    expect(init.body).toBeUndefined();
    expect(init.method).toBe("POST");
    expect(init.headers.Topic).toMatch(/^[\w-]{32}$/);
    expect(options).toEqual({ env: {}, maxHops: 0 });
    const [header, claims, sig] = init.headers.authorization
      .slice(8)
      .split(", ")[0]
      .split(".");
    expect(init.headers.authorization).toBe(
      `vapid t=${header}.${claims}.${sig}, k=${publicKey}`
    );
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({
      typ: "JWT",
      alg: "ES256",
    });
    const decoded = JSON.parse(Buffer.from(claims, "base64url").toString());
    expect(decoded).toEqual({
      aud: "https://fcm.googleapis.com",
      sub: subject,
      exp: expect.any(Number),
    });
    expect(decoded.exp).toBeGreaterThan(Date.now() / 1000);
    expect(decoded.exp).toBeLessThanOrEqual(Date.now() / 1000 + 300);
    expect(
      verify(
        "sha256",
        Buffer.from(`${header}.${claims}`),
        { key: keys.publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(sig, "base64url")
      )
    ).toBe(true);
  });
  it("never retries a rejected or uncertain delivery", async () => {
    const { ticket } = await enroll(expect);
    send
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce(new Response(null, { status: 410 }));
    for (let i = 0; i < 2; i++) {
      const args = { ...actor, messageId: randomUUID(), ticket };
      expect(await notifyReply(args)).toBe(false);
      expect(await notifyReply(args)).toBe(false);
    }
    expect(send).toHaveBeenCalledTimes(2);
  });
});
