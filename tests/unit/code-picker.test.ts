import { type ComponentProps, createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { CodeImportButton } from "@/components/code-import-button";
import { prepareCodeImport } from "@/lib/chat/code-import";
import { codeScopeHeaders } from "@/lib/chat/code-scope";

const controls = vi.hoisted(() => ({
  userId: "synthetic",
  buttons: new Map<string, ComponentProps<"button">>(),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: controls.userId } } }),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: vi.fn((initial: unknown) => [initial, vi.fn()]),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: "div",
  DialogContent: "div",
  DialogTitle: "h2",
  DialogDescription: "p",
  DialogTrigger: ({ children }: ComponentProps<"div">) => children,
}));
vi.mock("@/components/ui/button", () => ({
  Button: (props: ComponentProps<"button">) => {
    controls.buttons.set(String(props.children), props);
    return createElement("button", { type: "button" }, props.children);
  },
}));
const send = vi.fn();
function render(lang: "ar" | "en", canSend: boolean) {
  const source = prepareCodeImport("demo.ts", `${"x".repeat(5120)}end-of-code`);
  for (const value of [
    true,
    [{ id: "file", source, state: "local" }],
    0,
    1,
    false,
  ]) {
    vi.mocked(useState).mockReturnValueOnce([value, vi.fn()]);
  }
  return renderToStaticMarkup(
    createElement(CodeImportButton, {
      lang,
      canSend,
      organizationId: "org",
      prompt: "Review",
      onSend: send,
      target: { current: null },
    })
  );
}
afterEach(() => {
  controls.buttons.clear();
  send.mockClear();
  controls.userId = "synthetic";
  vi.mocked(useState).mockReset();
});
it("shows only the chosen part and requires an explicit action to send it", () => {
  const html = render("en", true);
  expect(html).toContain("end-of-code");
  expect(html).not.toContain("x".repeat(5120));
  expect(send).not.toHaveBeenCalled();
  const button = controls.buttons.get("Send question and selected part");
  expect(button?.disabled).toBe(false);
  button?.onClick?.({} as never);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("end-of-code"),
    { userId: "synthetic", organizationId: "org" }
  );
  expect(
    codeScopeHeaders(send.mock.calls[0][1])["x-zooka-document-workspace"]
  ).toBe("org");
});
it("keeps review and save separate from chat when sending is unavailable", () => {
  const html = render("ar", false);
  expect(html).toContain("حفظ الملف كاملًا");
  const button = controls.buttons.get("إرسال السؤال والجزء المعروض");
  expect(button?.disabled).toBe(true);
  button?.onClick?.({} as never);
  expect(send).not.toHaveBeenCalled();
});
it("requires an authenticated user before showing the picker", () => {
  controls.userId = "";
  expect(render("en", true)).toBe("");
});
