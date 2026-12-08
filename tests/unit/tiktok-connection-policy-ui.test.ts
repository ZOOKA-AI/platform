import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  xhr: vi.fn(),
  workspace: vi.fn(),
  entitlements: vi.fn(),
  tenantPhase: vi.fn(async (_scope: unknown, work: () => Promise<unknown>) => work()),
  lang: "en" as "ar" | "en",
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: vi.fn(),
  useRef: () => ({ current: null }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }), redirect: vi.fn() }));
vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => React.createElement("a", props) }));
vi.mock("@/components/confirm-destructive-action", () => ({
  ConfirmDestructiveAction: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ size: _size, variant: _variant, ...props }: React.ComponentProps<"button"> & { size?: string; variant?: string }) => React.createElement("button", props),
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: mocks.workspace }));
vi.mock("@/lib/i18n", () => ({ getLang: () => mocks.lang }));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: mocks.tenantPhase }));
vi.mock("@/lib/saas/entitlements", () => ({ getWorkspaceEntitlements: mocks.entitlements }));
vi.mock("@/lib/integrations/tiktok/config", () => ({
  isTiktokConfigured: () => true,
  tiktokRedirectUri: () => "https://example.invalid/api/integrations/tiktok/callback",
  TIKTOK_SCOPES: ["user.info.basic", "video.upload"],
}));
vi.mock("@/lib/integrations/tiktok/store", () => ({
  getTiktokConnectionView: async () => ({ connected: false, displayName: null, openId: null, scopes: [], accessExpiresAt: null, updatedAt: null }),
  isTiktokStorageKeyPresent: () => true,
  listUploads: async () => [],
}));

import TiktokIntegrationPage from "@/app/(chat)/workspace/integrations/tiktok/page";
import { TiktokConnectionPanel, type TiktokPanelProps } from "@/components/tiktok-connection-panel";

let states: unknown[];
let cursor: number;
let lastXhr: {
  open: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  upload: Record<string, unknown>;
  onload?: () => void;
  status: number;
  responseText: string;
} | undefined;

function props(overrides: Partial<TiktokPanelProps> = {}): TiktokPanelProps {
  return {
    configured: true,
    canManage: true,
    hasPaidPlan: false,
    lang: "en",
    redirectUri: "https://example.invalid/api/integrations/tiktok/callback",
    connection: { connected: true, displayName: "QA creator", openId: "qa-creator", scopes: [], accessExpiresAt: null, updatedAt: null },
    uploads: [],
    flash: { connected: false, account: null, error: null },
    ...overrides,
  };
}

function render(input = props()) {
  cursor = 0;
  return TiktokConnectionPanel(input);
}

function findProps<T>(tree: React.ReactNode, predicate: (element: React.ReactElement) => boolean): T | undefined {
  let found: T | undefined;
  React.Children.forEach(tree, (child) => {
    if (found || !React.isValidElement<{ children?: React.ReactNode }>(child)) return;
    found = predicate(child) ? child.props as T : findProps<T>(child.props.children, predicate);
  });
  return found;
}

function uploadButton(tree: React.ReactNode) {
  return findProps<React.ComponentProps<"button">>(tree, (element) => element.type === "button" && (element.props as Record<string, unknown>)["data-testid"] === "tiktok-upload-button");
}

beforeEach(() => {
  vi.clearAllMocks();
  states = [new File(["isolated fixture"], "qa-video.mp4", { type: "video/mp4" })];
  cursor = 0;
  lastXhr = undefined;
  mocks.lang = "en";
  mocks.workspace.mockResolvedValue({ organizationId: "qa-workspace", user: { id: "qa-user", type: "regular" }, role: "owner" });
  mocks.entitlements.mockImplementation(async (_organizationId, phase) => {
    await phase(async () => undefined);
    return { isPaid: false, canConnectIntegrations: true, canUseAgentMode: false };
  });
  vi.mocked(React.useState).mockImplementation(((initial?: unknown) => {
    const index = cursor++;
    if (!(index in states)) states[index] = initial;
    return [states[index], (value: unknown) => {
      states[index] = typeof value === "function" ? value(states[index]) : value;
    }];
  }) as typeof React.useState);
  vi.stubGlobal("XMLHttpRequest", class {
    open = vi.fn();
    send = vi.fn();
    upload = {};
    status = 402;
    responseText = JSON.stringify({ error: "paid_plan_required" });
    constructor() { mocks.xhr(); lastXhr = this; }
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("TikTok manual upload plan boundary", () => {
  it.each(["ar", "en"] as const)("keeps Free account connection available while blocking uploads (%s)", (lang) => {
    const input = props({ lang, connection: { ...props().connection, connected: false } });
    const tree = render(input);
    const html = renderToStaticMarkup(tree);
    expect(html).toContain('href="/api/integrations/tiktok/authorize"');
    expect(html).toContain(lang === "ar" ? "ترقية لرفع الفيديو" : "Upgrade to upload video");
    expect(uploadButton(tree)?.disabled).toBe(true);
    uploadButton(tree)?.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
    expect(mocks.xhr).not.toHaveBeenCalled();
  });

  it("keeps a paid non-admin from uploading or managing the connection", () => {
    const input = props({ hasPaidPlan: true, canManage: false });
    const tree = render(input);
    expect(uploadButton(tree)?.disabled).toBe(true);
    expect(renderToStaticMarkup(tree)).not.toContain("Disconnect account");
    uploadButton(tree)?.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
    expect(mocks.xhr).not.toHaveBeenCalled();
  });

  it("preserves the paid owner's manual upload action without an Agent-run requirement", () => {
    const tree = render(props({ hasPaidPlan: true }));
    expect(uploadButton(tree)?.disabled).toBe(false);
    uploadButton(tree)?.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
    expect(lastXhr?.open).toHaveBeenCalledExactlyOnceWith("POST", "/api/integrations/tiktok/upload");
    expect(lastXhr?.send).toHaveBeenCalledOnce();
  });

  it.each(["ar", "en"] as const)("explains a server paid-plan denial after the page was loaded (%s)", (lang) => {
    const input = props({ hasPaidPlan: true, lang });
    uploadButton(render(input))?.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
    lastXhr?.onload?.();
    const html = renderToStaticMarkup(render(input));
    expect(html).toContain(lang === "ar" ? "رفع الفيديو إلى تيك توك يتطلب خطة مدفوعة" : "Uploading video to TikTok requires a paid plan");
    expect(html).not.toContain("paid_plan_required");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("passes the server plan separately from Agent availability using authenticated DB phases", async () => {
    const tree = await TiktokIntegrationPage({ searchParams: Promise.resolve({}) });
    const panel = findProps<TiktokPanelProps>(tree, (element) => element.type === TiktokConnectionPanel);
    expect(panel).toMatchObject({ canManage: true, hasPaidPlan: false });
    expect(mocks.tenantPhase).toHaveBeenCalledWith({ organizationId: "qa-workspace", userId: "qa-user" }, expect.any(Function));
    mocks.entitlements.mockResolvedValue({ isPaid: true, canUseAgentMode: false });
    const paidTree = await TiktokIntegrationPage({ searchParams: Promise.resolve({}) });
    expect(findProps<TiktokPanelProps>(paidTree, (element) => element.type === TiktokConnectionPanel)).toMatchObject({ canManage: true, hasPaidPlan: true });
  });

  it("does not grant connection management to a guest workspace owner", async () => {
    mocks.workspace.mockResolvedValue({ organizationId: "qa-workspace", user: { id: "qa-guest", type: "guest" }, role: "owner" });
    const tree = await TiktokIntegrationPage({ searchParams: Promise.resolve({}) });
    expect(findProps<TiktokPanelProps>(tree, (element) => element.type === TiktokConnectionPanel)?.canManage).toBe(false);
  });
});
