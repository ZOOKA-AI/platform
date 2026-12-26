import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useChatVisibility } from "@/hooks/use-chat-visibility";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  read: vi.fn(),
  mutate: vi.fn(),
  error: vi.fn(),
  pages: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));
vi.mock("@/app/(chat)/actions", () => ({
  updateChatVisibility: mocks.update,
  readChatVisibility: mocks.read,
}));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({ lang: "en", organizationId: "org" }),
}));
vi.mock("@/components/sidebar-history", () => ({
  getChatHistoryPaginationKey: vi.fn(),
}));
vi.mock("swr/infinite", () => ({ unstable_serialize: () => "history" }));
vi.mock("swr", () => ({
  default: () => ({ data: "private" }),
  useSWRConfig: () => ({ mutate: mocks.mutate, cache: { get: mocks.pages } }),
}));

const key = ["org", "chat", "visibility"];
const render = () =>
  useChatVisibility({ chatId: "chat", initialVisibilityType: "private" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("window", { location: { pathname: "/chat/chat" } });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("leaves the displayed visibility alone until the server confirms publication", async () => {
  const result = Promise.withResolvers<string>();
  mocks.update.mockReturnValue(result.promise);
  const pending = render().setVisibilityType("public");
  expect(mocks.mutate).not.toHaveBeenCalled();
  result.resolve("public");
  await pending;
  expect(mocks.mutate.mock.calls).toEqual([
    [key, "public", false],
    ["history"],
  ]);
  expect(mocks.error).not.toHaveBeenCalled();
});

it("reconciles a denied sidebar publication on the new-chat page", async () => {
  window.location.pathname = "/";
  mocks.pages.mockReturnValue({ data: [{ chats: [{ id: "chat" }] }] });
  mocks.update.mockResolvedValue("private");
  await render().setVisibilityType("public");
  expect(mocks.mutate.mock.calls).toEqual([
    [key, "private", false],
    ["history"],
  ]);
  expect(mocks.error).toHaveBeenCalledWith(
    expect.stringContaining("stay private")
  );
});

it("does not claim a failed privacy change succeeded", async () => {
  mocks.update.mockRejectedValue(new Error("offline"));
  await render().setVisibilityType("private");
  expect(mocks.mutate.mock.calls).toEqual([["history"]]);
  expect(mocks.error).toHaveBeenCalledOnce();
});

it("preserves the first-message visibility choice for an unsaved chat", async () => {
  window.location.pathname = "/";
  await render().setVisibilityType("public");
  expect(mocks.mutate.mock.calls).toEqual([[key, "public", false]]);
  expect(mocks.update).not.toHaveBeenCalled();
});

it("reconciles a public selection with the tenant's saved private chat after a turn", async () => {
  mocks.mutate.mockImplementation(async (target, update) =>
    target === "history"
      ? [
          {
            chats: [
              { id: "chat", organizationId: "org", visibility: "private" },
            ],
          },
        ]
      : update("public")
  );
  await render().refreshChatHistory();
  expect(mocks.mutate).toHaveBeenCalledWith(key, expect.any(Function), false);
  expect(await mocks.mutate.mock.results[0].value).toBe("private");
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});

it("ignores another tenant and cached later pages when refreshing an older chat", async () => {
  mocks.mutate.mockImplementation(async (target, update) =>
    target === "history"
      ? [
          {
            chats: [
              { id: "chat", organizationId: "another", visibility: "public" },
            ],
          },
          {
            chats: [
              { id: "chat", organizationId: "org", visibility: "public" },
            ],
          },
        ]
      : update("public")
  );
  mocks.read.mockResolvedValue("private");
  await render().refreshChatHistory();
  expect(mocks.read).toHaveBeenCalledWith("chat");
  expect(await mocks.mutate.mock.results[0].value).toBe("private");
});
