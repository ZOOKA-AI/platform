import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OAuthConnectionControl } from "@/components/oauth-connection-control";
import {
  createClientComponentRoot,
  requireFixture,
} from "../support/client-component-dom";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/components/confirm-destructive-action", () => ({
  ConfirmDestructiveAction: ({ onConfirm }: { onConfirm: () => void }) =>
    createElement("button", { type: "button", onClick: onConfirm }, "confirm"),
}));
const request = vi.fn<typeof fetch>();
let root: Awaited<ReturnType<typeof createClientComponentRoot>>;
beforeEach(async () => {
  request.mockReset();
  refresh.mockClear();
  vi.stubGlobal("fetch", request);
  root = await createClientComponentRoot();
});
afterEach(async () => {
  await root.unmount();
  vi.unstubAllGlobals();
});

it.each(["ar", "en"] as const)(
  "shows a changed connection after conflict and never repeats the deletion (%s)",
  async (lang) => {
    const displayedOrganizationId = "00000000-0000-4000-8000-000000000003";
    request
      .mockResolvedValueOnce(
        Response.json({
          configured: false,
          connected: true,
          credentialSource: "workspace",
          accountName: "previous-connection",
        })
      )
      .mockResolvedValueOnce(
        Response.json({ error: "connection_changed" }, { status: 409 })
      )
      .mockResolvedValueOnce(
        Response.json({
          configured: true,
          connected: true,
          accountName: "new-account",
        })
      );
    await root.render(
      createElement(OAuthConnectionControl, {
        lang,
        provider: "vercel",
        label: "Vercel",
        canManage: true,
        displayedOrganizationId,
        tokenHint: "",
      })
    );
    expect(root.container.textContent).toContain("previous-connection");
    const button = requireFixture(
      root.container.find((node) => node.tagName === "BUTTON")
    );
    await act(async () => button.dispatch("click"));
    expect(
      request.mock.calls.map(([url, opts]) => [url, opts?.method])
    ).toEqual([
      ["/api/integrations/vercel", "GET"],
      ["/api/integrations/vercel?credential=workspace", "DELETE"],
      ["/api/integrations/vercel", "GET"],
    ]);
    expect(
      new Headers(request.mock.calls[1]?.[1]?.headers).get(
        "x-displayed-organization-id"
      )
    ).toBe(displayedOrganizationId);
    expect(refresh).toHaveBeenCalledOnce();
    expect(root.container.textContent).toContain("new-account");
    expect(root.container.textContent).not.toContain("previous-connection");
    expect(root.container.textContent).toContain(
      lang === "ar" ? "تغيّر الاتصال" : "connection changed"
    );
  }
);
