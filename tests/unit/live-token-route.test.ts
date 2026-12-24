import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POST } from "@/app/api/live/token/route";
import { verifyAccessToken } from "@/lib/live/token";

const { getWorkspaceContext, getChatById } = vi.hoisted(() => ({
  getWorkspaceContext: vi.fn(),
  getChatById: vi.fn(),
}));

vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext }));
vi.mock("@/lib/db/queries", () => ({ getChatById }));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));

const chatId = "12345678-1234-4234-8234-123456789abc";
const secret = "test-only-live-signing-secret";

function member(id: string, organizationId = "org-a") {
  getWorkspaceContext.mockResolvedValue({ organizationId, user: { id } });
}

function request(slug = chatId) {
  return new Request("https://app.example.test/api/live/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ slug }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("LIVEKIT_URL", "wss://live.example.test");
  vi.stubEnv("LIVEKIT_API_KEY", "test-key");
  vi.stubEnv("LIVEKIT_API_SECRET", secret);
  member("owner");
});

afterEach(() => vi.unstubAllEnvs());

describe("Live chat token authorization", () => {
  test("refuses a private-chat token for another member of the workspace", async () => {
    member("other");
    getChatById.mockResolvedValue({ userId: "owner", visibility: "private" });
    const response = await POST(request());
    expect(getChatById).toHaveBeenCalledWith({
      id: chatId,
      organizationId: "org-a",
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden_chat" });
  });

  test("keeps an owner's room stable across devices and the first private save", async () => {
    getChatById.mockResolvedValueOnce(null);
    getChatById.mockResolvedValueOnce({
      userId: "owner",
      visibility: "private",
    });
    const beforeSave = await (await POST(request())).json();
    const afterSave = await (await POST(request())).json();
    expect(afterSave.room).toBe(beforeSave.room);
    const original = verifyAccessToken(beforeSave.token, secret);
    const persisted = verifyAccessToken(afterSave.token, secret);
    expect(persisted.sub).not.toBe(original.sub);
    expect(persisted.video).toMatchObject({
      room: `ws_org-a__${chatId}__user_owner`,
    });
  });

  test("scopes a missing chat room to both workspace and user", async () => {
    getChatById.mockResolvedValue(null);
    const original = await (await POST(request())).json();
    member("other");
    const otherUser = await (await POST(request())).json();
    member("owner", "org-b");
    const otherWorkspace = await (await POST(request())).json();
    expect(
      new Set([original.room, otherUser.room, otherWorkspace.room]).size
    ).toBe(3);
    expect(getChatById).toHaveBeenLastCalledWith({
      id: chatId,
      organizationId: "org-b",
    });
  });

  test("preserves shared chat rooms and named workspace rooms", async () => {
    getChatById.mockResolvedValue({ userId: "owner", visibility: "public" });
    member("other");
    const shared = await (await POST(request())).json();
    const named = await (await POST(request("standup"))).json();
    expect(shared.room).toBe(`ws_org-a__${chatId}`);
    expect(named.room).toBe("ws_org-a__standup");
    expect(getChatById).toHaveBeenCalledTimes(1);
  });
});
