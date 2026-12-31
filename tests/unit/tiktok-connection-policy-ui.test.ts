import {
  Children,
  type ComponentProps,
  createElement,
  isValidElement,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useState,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  xhr: vi.fn(),
  workspace: vi.fn(),
  entitlements: vi.fn(),
  connectionView: vi.fn(),
  uploads: vi.fn(),
  tenantPhase: vi.fn(async (_scope: unknown, work: () => Promise<unknown>) =>
    work()
  ),
  lang: "en" as "ar" | "en",
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: vi.fn(),
  useRef: () => ({ current: null }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));
vi.mock("next/link", () => ({
  default: (props: ComponentProps<"a">) => createElement("a", props),
}));
vi.mock("@/components/confirm-destructive-action", () => ({
  ConfirmDestructiveAction: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({
    size: _size,
    variant: _variant,
    ...props
  }: ComponentProps<"button"> & { size?: string; variant?: string }) =>
    createElement("button", { type: "button", ...props }),
}));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: mocks.workspace,
}));
vi.mock("@/lib/i18n", () => ({ getLang: () => mocks.lang }));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: mocks.tenantPhase,
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: mocks.entitlements,
}));
vi.mock("@/lib/integrations/tiktok/config", () => ({
  isTiktokConfigured: () => true,
  tiktokRedirectUri: () =>
    "https://example.invalid/api/integrations/tiktok/callback",
  TIKTOK_SCOPES: ["user.info.basic", "video.upload"],
}));
vi.mock("@/lib/integrations/tiktok/store", () => ({
  getTiktokConnectionView: mocks.connectionView,
  isTiktokStorageKeyPresent: () => true,
  listUploads: mocks.uploads,
}));

import TiktokIntegrationPage from "@/app/(chat)/workspace/integrations/tiktok/page";
import {
  TiktokConnectionPanel,
  type TiktokPanelProps,
} from "@/components/tiktok-connection-panel";

let states: unknown[];
let cursor: number;
let lastXhr:
  | {
      open: ReturnType<typeof vi.fn>;
      send: ReturnType<typeof vi.fn>;
      upload: Record<string, unknown>;
      onload?: () => void;
      status: number;
      responseText: string;
    }
  | undefined;

function props(overrides: Partial<TiktokPanelProps> = {}): TiktokPanelProps {
  return {
    configured: true,
    canManage: true,
    canUploadVideos: true,
    hasPaidPlan: false,
    lang: "en",
    redirectUri: "https://example.invalid/api/integrations/tiktok/callback",
    connection: {
      connected: true,
      displayName: "QA creator",
      openId: "qa-creator",
      scopes: [],
      accessExpiresAt: null,
      updatedAt: null,
    },
    uploads: [],
    flash: { connected: false, account: null, error: null },
    ...overrides,
  };
}

function render(input = props()) {
  cursor = 0;
  return TiktokConnectionPanel(input);
}

function findProps<T>(
  tree: ReactNode,
  predicate: (element: ReactElement) => boolean
): T | undefined {
  let found: T | undefined;
  Children.forEach(tree, (child) => {
    if (found || !isValidElement<{ children?: ReactNode }>(child)) {
      return;
    }
    found = predicate(child)
      ? (child.props as T)
      : findProps<T>(child.props.children, predicate);
  });
  return found;
}

function uploadButton(tree: ReactNode) {
  return findProps<ComponentProps<"button">>(
    tree,
    (element) =>
      element.type === "button" &&
      (element.props as Record<string, unknown>)["data-testid"] ===
        "tiktok-upload-button"
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  states = [
    new File(["isolated fixture"], "qa-video.mp4", { type: "video/mp4" }),
  ];
  cursor = 0;
  lastXhr = undefined;
  mocks.lang = "en";
  mocks.workspace.mockResolvedValue({
    organizationId: "qa-workspace",
    user: { id: "qa-user", type: "regular" },
    role: "owner",
  });
  mocks.tenantPhase.mockImplementation(async (_scope, work) => work());
  mocks.connectionView.mockResolvedValue({
    connected: false,
    displayName: null,
    openId: null,
    scopes: [],
    accessExpiresAt: null,
    updatedAt: null,
  });
  mocks.uploads.mockResolvedValue([]);
  mocks.entitlements.mockImplementation(async (_organizationId, phase) => {
    await phase(async () => undefined);
    return {
      isPaid: false,
      canConnectIntegrations: true,
      canUseAgentMode: false,
    };
  });
  vi.mocked(useState).mockImplementation(((initial?: unknown) => {
    const index = cursor++;
    if (!(index in states)) {
      states[index] = initial;
    }
    return [
      states[index],
      (value: unknown) => {
        states[index] =
          typeof value === "function" ? value(states[index]) : value;
      },
    ];
  }) as typeof useState);
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      open = vi.fn();
      send = vi.fn();
      upload = {};
      status = 402;
      responseText = JSON.stringify({ error: "paid_plan_required" });
      constructor() {
        mocks.xhr();
        lastXhr = this;
      }
    }
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TikTok manual upload plan boundary", () => {
  it.each(["ar", "en"] as const)(
    "keeps Free account connection available while blocking uploads (%s)",
    (lang) => {
      const input = props({
        lang,
        connection: { ...props().connection, connected: false },
      });
      const tree = render(input);
      const html = renderToStaticMarkup(tree);
      expect(html).toContain('href="/api/integrations/tiktok/authorize"');
      expect(html).toContain(
        lang === "ar" ? "ترقية لرفع الفيديو" : "Upgrade to upload video"
      );
      expect(uploadButton(tree)?.disabled).toBe(true);
      uploadButton(tree)?.onClick?.({} as MouseEvent<HTMLButtonElement>);
      expect(mocks.xhr).not.toHaveBeenCalled();
    }
  );

  it("lets a paid member manage their personal connection while keeping manual upload restricted", () => {
    const input = props({ hasPaidPlan: true, canUploadVideos: false });
    const tree = render(input);
    expect(uploadButton(tree)?.disabled).toBe(true);
    expect(renderToStaticMarkup(tree)).toContain("Disconnect");
    uploadButton(tree)?.onClick?.({} as MouseEvent<HTMLButtonElement>);
    expect(mocks.xhr).not.toHaveBeenCalled();
  });

  it("preserves the paid owner's manual upload action without an Agent-run requirement", () => {
    const tree = render(props({ hasPaidPlan: true }));
    expect(uploadButton(tree)?.disabled).toBe(false);
    uploadButton(tree)?.onClick?.({} as MouseEvent<HTMLButtonElement>);
    expect(lastXhr?.open).toHaveBeenCalledExactlyOnceWith(
      "POST",
      "/api/integrations/tiktok/upload"
    );
    expect(lastXhr?.send).toHaveBeenCalledOnce();
  });

  it.each(["ar", "en"] as const)(
    "explains a server paid-plan denial after the page was loaded (%s)",
    (lang) => {
      const input = props({ hasPaidPlan: true, lang });
      uploadButton(render(input))?.onClick?.(
        {} as MouseEvent<HTMLButtonElement>
      );
      lastXhr?.onload?.();
      const html = renderToStaticMarkup(render(input));
      expect(html).toContain(
        lang === "ar"
          ? "رفع الفيديو إلى تيك توك يتطلب خطة مدفوعة"
          : "Uploading video to TikTok requires a paid plan"
      );
      expect(html).not.toContain("paid_plan_required");
      expect(mocks.refresh).not.toHaveBeenCalled();
    }
  );

  it("passes the server plan separately from Agent availability using authenticated DB phases", async () => {
    const tree = await TiktokIntegrationPage({
      searchParams: Promise.resolve({}),
    });
    const panel = findProps<TiktokPanelProps>(
      tree,
      (element) => element.type === TiktokConnectionPanel
    );
    expect(panel).toMatchObject({
      canManage: true,
      canUploadVideos: true,
      hasPaidPlan: false,
    });
    expect(mocks.tenantPhase).toHaveBeenCalledWith(
      { organizationId: "qa-workspace", userId: "qa-user" },
      expect.any(Function)
    );
    mocks.entitlements.mockResolvedValue({
      isPaid: true,
      canUseAgentMode: false,
    });
    const paidTree = await TiktokIntegrationPage({
      searchParams: Promise.resolve({}),
    });
    expect(
      findProps<TiktokPanelProps>(
        paidTree,
        (element) => element.type === TiktokConnectionPanel
      )
    ).toMatchObject({
      canManage: true,
      canUploadVideos: true,
      hasPaidPlan: true,
    });
  });

  it.each([
    { organizationId: "qa-workspace-a", userId: "qa-creator-a" },
    { organizationId: "qa-workspace-b", userId: "qa-creator-b" },
  ])(
    "keeps every creator read scoped to $organizationId/$userId without enclosing external billing",
    async (identity) => {
      type ActivePhase = typeof identity & { id: number };
      let activePhase: ActivePhase | null = null;
      let phaseNumber = 0;
      const reads: Array<{ name: string; phase: ActivePhase }> = [];
      const externalBilling = vi.fn(() => {
        expect(activePhase).toBeNull();
      });
      const connection = props().connection;
      const uploads = [
        {
          publishId: "qa-publish",
          fileName: "qa-video.mp4",
          fileSize: 16,
          status: "UPLOADED",
          failReason: null,
          uploadedBytes: 16,
          createdAt: "2026-12-08T00:00:00Z",
        },
      ];

      const recordRead = (name: string) => {
        expect(
          activePhase,
          `${name} must run inside an authenticated DB phase`
        ).toMatchObject(identity);
        if (!activePhase) {
          throw new Error(`${name}: missing tenant scope`);
        }
        reads.push({ name, phase: activePhase });
      };
      mocks.workspace.mockResolvedValue({
        organizationId: identity.organizationId,
        user: { id: identity.userId, type: "regular" },
        role: "owner",
      });
      mocks.tenantPhase.mockImplementation(async (scope, work) => {
        expect(scope).toEqual(identity);
        const previous = activePhase;
        activePhase = { ...identity, id: ++phaseNumber };
        try {
          return await work();
        } finally {
          activePhase = previous;
        }
      });
      mocks.entitlements.mockImplementation(async (organizationId, phase) => {
        expect(organizationId).toBe(identity.organizationId);
        await phase(async () => {
          recordRead("entitlements");
        });
        externalBilling();
        return {
          isPaid: true,
          canConnectIntegrations: true,
          canUseAgentMode: false,
        };
      });
      mocks.connectionView.mockImplementation(
        async (organizationId, userId) => {
          expect({ organizationId, userId }).toEqual(identity);
          recordRead("connection");
          return connection;
        }
      );
      mocks.uploads.mockImplementation(
        async (organizationId, userId, limit) => {
          expect({ organizationId, userId }).toEqual(identity);
          expect(limit).toBe(10);
          recordRead("uploads");
          return uploads;
        }
      );

      const tree = await TiktokIntegrationPage({
        searchParams: Promise.resolve({}),
      });
      const panel = findProps<TiktokPanelProps>(
        tree,
        (element) => element.type === TiktokConnectionPanel
      );
      expect(panel).toMatchObject({ connection, uploads, hasPaidPlan: true });
      expect(reads.map(({ name, phase }) => [name, phase.id])).toEqual([
        ["entitlements", 1],
        ["connection", 2],
        ["uploads", 2],
      ]);
      expect(mocks.tenantPhase).toHaveBeenCalledTimes(2);
      expect(externalBilling).toHaveBeenCalledOnce();
      expect(activePhase).toBeNull();
    }
  );

  it("does not grant connection management to a guest workspace owner", async () => {
    mocks.workspace.mockResolvedValue({
      organizationId: "qa-workspace",
      user: { id: "qa-guest", type: "guest" },
      role: "owner",
    });
    await expect(
      TiktokIntegrationPage({ searchParams: Promise.resolve({}) })
    ).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(mocks.connectionView).not.toHaveBeenCalled();
    expect(mocks.entitlements).not.toHaveBeenCalled();
  });

  it("lets a Free member connect their own account without enabling admin uploads", async () => {
    mocks.workspace.mockResolvedValue({
      organizationId: "qa-workspace",
      user: { id: "qa-member", type: "regular" },
      role: "member",
    });
    const tree = await TiktokIntegrationPage({
      searchParams: Promise.resolve({ returnTo: "/chat/pending-task" }),
    });
    expect(
      findProps<TiktokPanelProps>(
        tree,
        (element) => element.type === TiktokConnectionPanel
      )
    ).toMatchObject({
      canManage: true,
      canUploadVideos: false,
      hasPaidPlan: false,
      returnTo: "/chat/pending-task",
    });
  });

  it("uses the actual account and connection state instead of success text in a URL", async () => {
    const tree = await TiktokIntegrationPage({
      searchParams: Promise.resolve({
        connected: "1",
        account: "Someone else's account",
        returnTo: "https://other.example/chat/x",
      }),
    });
    expect(
      findProps<TiktokPanelProps>(
        tree,
        (element) => element.type === TiktokConnectionPanel
      )
    ).toMatchObject({
      flash: { connected: false, account: null },
      returnTo: null,
    });
  });

  it.each([false, true])(
    "does not claim provider revocation beyond its actual result (%s)",
    async (revokedAtProvider) => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            Response.json({ disconnected: true, revokedAtProvider })
          )
      );
      const tree = render();
      const control = findProps<{ onConfirm: () => Promise<void> }>(
        tree,
        (element) =>
          typeof (element.props as Record<string, unknown>).onConfirm ===
          "function"
      );
      expect(control).toBeDefined();
      await control?.onConfirm();
      await vi.waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
      const html = renderToStaticMarkup(render());
      expect(html).toContain(
        revokedAtProvider
          ? "TikTok revoked its authorization."
          : "TikTok revocation could not be confirmed"
      );
      expect(mocks.refresh).toHaveBeenCalledOnce();
    }
  );

  it("keeps a failed own-account disconnect visible and does not refresh as if it succeeded", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ disconnected: false, revokedAtProvider: false })
        )
    );
    const control = findProps<{ onConfirm: () => Promise<void> }>(
      render(),
      (element) =>
        typeof (element.props as Record<string, unknown>).onConfirm ===
        "function"
    );
    await control?.onConfirm();
    await vi.waitFor(() =>
      expect(renderToStaticMarkup(render())).toContain(
        "Could not disconnect your account."
      )
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
