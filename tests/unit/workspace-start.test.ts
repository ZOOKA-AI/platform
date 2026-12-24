import { act, type ComponentProps, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkspaceStart } from "@/components/workspace-start";
import {
  prepareWorkspaceDraft,
  takeWorkspaceDraft,
} from "@/lib/chat/workspace-draft";
import {
  createClientComponentRoot,
  requireFixture,
} from "../support/client-component-dom";

const state = vi.hoisted(() => ({
  lang: "ar",
  isGuest: false,
  canUseAgentMode: true,
  organizationId: "workspace",
  push: vi.fn(),
}));
vi.mock("@/components/billing-provider", () => ({ useBilling: () => state }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock("next/link", () => ({
  default: ({ href, children }: ComponentProps<"a">) =>
    createElement("a", { href }, children),
}));

const scope = { organizationId: "workspace", userId: "actor" };
const text = "اقرأ مصدرين ثم أنشئ مستندًا خاصًا";
let root: Awaited<ReturnType<typeof createClientComponentRoot>>;
beforeEach(async () => {
  root = await createClientComponentRoot();
  const items = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  });
  vi.stubGlobal("fetch", vi.fn());
  state.lang = "ar";
  state.isGuest = false;
  state.canUseAgentMode = true;
  state.push.mockReset();
});

afterEach(async () => {
  await root.unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(["ar", "en"])(
  "opens an editable private draft from the signed-in home in %s",
  async (lang) => {
    state.lang = lang;
    await root.render(createElement(WorkspaceStart, { userId: scope.userId }));
    const { container } = root;
    expect(container.textContent).toContain(
      lang === "ar" ? "اسأل زوكا" : "Ask Zooka"
    );
    const docs = requireFixture(
      container.find(
        (node) => node.getAttribute("href") === "/workspace/documents"
      )
    );
    expect(docs.textContent).toBe(
      lang === "ar" ? "افتح مستنداتك" : "Open your documents"
    );
    const task = requireFixture(
      container.find(
        (node) => node.nodeName === "BUTTON" && node.type === "button"
      )
    );
    expect(task.textContent).toBe(lang === "ar" ? "نفّذ مهمة" : "Run a task");
    const input = requireFixture(
      container.find((node) => node.nodeName === "INPUT")
    );
    expect(input.getAttribute("name")).toBeNull();
    input.value = text;
    const form = requireFixture(
      container.find((node) => node.nodeName === "FORM")
    );
    for (const isTask of [false, true]) {
      await act(async () =>
        isTask ? task.dispatch("click") : form.dispatch("submit")
      );
      const url = new URL(
        state.push.mock.lastCall?.[0],
        "https://example.invalid"
      );
      expect(url.pathname).toBe("/");
      expect(url.searchParams.get("mode")).toBe(isTask ? "work" : null);
      expect(url.searchParams.has("prompt")).toBe(false);
      expect(url.searchParams.has("query")).toBe(false);
      expect(decodeURIComponent(url.href)).not.toContain(text);
      const id = requireFixture(url.searchParams.get("workspaceDraft"));
      expect(takeWorkspaceDraft(scope, id)).toBe(text);
      expect(takeWorkspaceDraft(scope, id)).toBeNull();
    }
    expect(state.push).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
  }
);

it("keeps agent access gated and private documents away from guest shortcuts", async () => {
  state.canUseAgentMode = false;
  await root.render(createElement(WorkspaceStart, { userId: scope.userId }));
  const button = requireFixture(
    root.container.find(
      (node) => node.nodeName === "BUTTON" && node.type === "button"
    )
  );
  expect(button.getAttribute("disabled")).not.toBeNull();
  await act(async () => button.dispatch("click"));
  expect(state.push).not.toHaveBeenCalled();
  state.isGuest = true;
  await root.render(createElement(WorkspaceStart, { userId: scope.userId }));
  expect(root.container.textContent).not.toContain("نفّذ مهمة");
  expect(root.container.textContent).not.toContain("افتح مستنداتك");
});

it("does not leak text into a URL when tab storage is unavailable", async () => {
  vi.stubGlobal("sessionStorage", null);
  await root.render(createElement(WorkspaceStart, { userId: scope.userId }));
  const form = requireFixture(
    root.container.find((node) => node.nodeName === "FORM")
  );
  await act(async () => form.dispatch("submit"));
  expect(
    root.container.find((node) => node.getAttribute("role") === "alert")
  ).toBeDefined();
  expect(state.push).not.toHaveBeenCalled();
});

it("refuses a different account, workspace, expired or mismatched draft", () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(100);
  function freshId() {
    const href = prepareWorkspaceDraft(scope, text, false);
    return requireFixture(
      new URL(href, "https://example.invalid").searchParams.get(
        "workspaceDraft"
      )
    );
  }
  expect(
    takeWorkspaceDraft({ ...scope, userId: "other" }, freshId())
  ).toBeNull();
  expect(
    takeWorkspaceDraft({ ...scope, organizationId: "other" }, freshId())
  ).toBeNull();
  const id = freshId();
  expect(takeWorkspaceDraft(scope, "old-id")).toBeNull();
  now.mockReturnValue(400_000);
  expect(takeWorkspaceDraft(scope, id)).toBeNull();
});
