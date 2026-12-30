import {
  type ComponentProps as ReactComponentProps,
  createElement as ReactCreateElement,
  useState as ReactUseState,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cursor: 0,
  filter: "all",
  directory: {} as Record<string, unknown>,
  probes: {} as Record<string, unknown>,
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: vi.fn(),
}));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({
    canConnectIntegrations: true,
    hasAgentPlan: true,
    isGuest: false,
    lang: "en",
  }),
}));
vi.mock("next/link", () => ({
  default: ({
    prefetch: _prefetch,
    ...props
  }: ReactComponentProps<"a"> & { prefetch?: boolean }) =>
    ReactCreateElement("a", props),
}));
vi.mock("@/components/connector-logo", () => ({ ConnectorLogo: () => null }));
vi.mock("@/components/token-connection-control", () => ({
  TokenConnectionControl: () => null,
}));
vi.mock("@/components/toast", () => ({ toast: vi.fn() }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: () => null,
  DialogContent: () => null,
  DialogDescription: () => null,
  DialogFooter: () => null,
  DialogHeader: () => null,
  DialogTitle: () => null,
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({
    asChild,
    variant: _variant,
    size: _size,
    ...props
  }: ReactComponentProps<"button"> & {
    asChild?: boolean;
    variant?: string;
    size?: string;
  }) =>
    asChild
      ? props.children
      : ReactCreateElement("button", { type: "submit", ...props }),
}));

import { SmartConnectCenter } from "@/components/smart-connect/smart-connect-center";

const payload = {
  canTest: true,
  stored: { connected: ["whatsapp"], needsReconnect: [] },
  plans: [
    {
      providerId: "whatsapp",
      name: "WhatsApp Business",
      nameAr: "واتساب للأعمال",
      method: "api_key",
      action: "token",
      connectUrl: "/settings/integrations?advanced=whatsapp",
      readOnlyConnectUrl: null,
      scopes: [],
      readOnlyNote: null,
      needsPastedSecret: true,
      tokenHint: {
        ar: "أدخل PHONE_NUMBER_ID|TOKEN وأضف ‎|WABA_ID لقراءة القوالب",
        en: "PHONE_NUMBER_ID|TOKEN, optionally followed by |WABA_ID for message templates",
        docsUrl: "https://developers.facebook.com/docs/whatsapp/cloud-api/",
      },
    },
  ],
  templates: { n8n: {}, mcp: {} },
};

beforeEach(() => {
  mocks.cursor = 0;
  mocks.filter = "all";
  mocks.directory = payload;
  mocks.probes = {
    whatsapp: {
      state: "INVALID_CREDENTIAL",
      code: "invalid_credentials",
      httpStatus: null,
    },
  };
  vi.mocked(ReactUseState).mockImplementation(((initial?: unknown) => {
    const index = mocks.cursor++;
    const value =
      index === 0
        ? mocks.directory
        : index === 2
          ? mocks.probes
          : index === 10
            ? mocks.filter
            : initial;
    return [value, vi.fn()];
  }) as typeof ReactUseState);
});

describe("invalid connector credential recovery", () => {
  it.each(["ar", "en"] as const)(
    "renders a correction action and the safe format hint (%s)",
    (lang) => {
      const html = renderToStaticMarkup(
        ReactCreateElement(SmartConnectCenter, { lang })
      );
      expect(html).toContain('data-state="INVALID_CREDENTIAL"');
      expect(html).toContain(
        lang === "ar" ? "صحّح بيانات الاتصال" : "Correct connection details"
      );
      expect(html).toContain(lang === "ar" ? "إعادة الربط" : "Reconnect");
      expect(html).toContain(
        lang === "ar"
          ? "صيغة بيانات الاتصال المحفوظة غير صحيحة"
          : "saved connection details have an invalid format"
      );
      expect(html).toContain("PHONE_NUMBER_ID|TOKEN");
      expect(html).not.toContain(
        lang === "ar"
          ? "جرّب اختبار الاتصال مجددًا"
          : "Try testing the connection again"
      );
    }
  );

  it("keeps the malformed connection visible in Needs attention", () => {
    mocks.filter = "attention";
    const html = renderToStaticMarkup(
      ReactCreateElement(SmartConnectCenter, { lang: "en" })
    );
    expect(html).toContain('data-provider="whatsapp"');
    expect(html).not.toContain("No services match the search or filters");
  });
});

describe("stored and verified connector states", () => {
  it.each(["ar", "en"] as const)(
    "separates saved, verified read and prior tool execution without assuming write access (%s)",
    (lang) => {
      for (const kind of ["stored", "read", "execution"]) {
        mocks.cursor = 0;
        mocks.directory = {
          ...payload,
          executable:
            kind === "execution" ? { whatsapp: "2026-12-18T00:00:00Z" } : {},
        };
        mocks.probes =
          kind === "stored" ? {} : { whatsapp: { state: "VERIFIED" } };
        const html = renderToStaticMarkup(
          ReactCreateElement(SmartConnectCenter, { lang })
        );
        expect(
          html.includes(
            lang === "ar" ? "متصل للقراءة" : "Connected for reading"
          )
        ).toBe(kind !== "stored");
        expect(
          html.includes(
            lang === "ar"
              ? "نجح تشغيل أداة سابقًا"
              : "A previous tool run succeeded"
          )
        ).toBe(kind === "execution");
        expect(
          html.includes(
            lang === "ar"
              ? "وصلاحية مناسبة وموافقتك"
              : "the right permissions and your approval"
          )
        ).toBe(kind !== "stored");
        expect(html).not.toContain("Executable ·");
      }
    }
  );

  it.each([null, "PROVIDER_UNAVAILABLE"])(
    "preserves a rejected WhatsApp credential during the next check (%s)",
    (state) => {
      mocks.directory = {
        ...payload,
        stored: {
          connected: [],
          needsReconnect: ["whatsapp"],
          invalidCredentials: ["whatsapp"],
        },
      };
      mocks.probes = state ? { whatsapp: { state } } : {};
      const html = renderToStaticMarkup(
        ReactCreateElement(SmartConnectCenter, { lang: "en" })
      );
      expect(html).toContain('data-state="INVALID_CREDENTIAL"');
      expect(html).not.toContain('data-state="CONNECTED"');
      expect(html).not.toContain("Try testing the connection again");
      expect(html).toContain(
        'href="/settings/integrations?advanced=whatsapp#connector-settings"'
      );
    }
  );

  it.each(["VERIFIED", "PROVIDER_UNAVAILABLE"])(
    "only confirms a manual Vercel key on a verified probe (%s)",
    (state) => {
      mocks.directory = {
        ...payload,
        stored: { connected: ["vercel"], needsReconnect: [] },
        plans: [
          {
            ...payload.plans[0],
            providerId: "vercel",
            name: "Vercel",
            nameAr: "فيرسل",
            oneTapPending: true,
          },
        ],
      };
      mocks.probes = {
        vercel: {
          state,
          detail: { credentialSource: "workspace", oneClickAvailable: false },
        },
      };
      const html = renderToStaticMarkup(
        ReactCreateElement(SmartConnectCenter, { lang: "en" })
      );
      expect(
        html.includes(
          "The manual connection works. One-click connection is unavailable."
        )
      ).toBe(state === "VERIFIED");
      expect(html).toContain("Manual key · one-click connection unavailable");
    }
  );
});
