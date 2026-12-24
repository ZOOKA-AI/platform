import { act, type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdminLayout from "@/app/(chat)/admin/layout";
import { AdminBottomNav } from "@/components/admin/admin-bottom-nav";
import { AdminNav } from "@/components/admin/admin-nav";
import { ADMIN_NAV } from "@/lib/admin/nav";
import {
  createClientComponentRoot,
  requireFixture,
} from "../support/client-component-dom";

const state = vi.hoisted(() => ({
  pathname: "/admin",
  lang: "en" as "ar" | "en",
  signedIn: true,
  admin: { userId: "fixture-admin", role: "admin" } as {
    userId: string;
    role: string;
  } | null,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("next/link", () => ({
  default: (props: ComponentProps<"a">) => createElement("a", props),
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: () =>
    state.signedIn ? { user: { id: "fixture-admin" }, role: "owner" } : null,
}));
vi.mock("@/lib/auth/platform-role", () => ({
  requirePlatformRole: () => state.admin,
}));
vi.mock("@/lib/i18n", () => ({ getLang: () => state.lang }));

const primary = [
  "/admin",
  "/admin/users",
  "/admin/agents",
  "/admin/integrations",
  "/admin/security",
];
const hrefs = (html: string) =>
  [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
const renderNav = (mobile = false) =>
  renderToStaticMarkup(createElement(AdminNav, { lang: state.lang, mobile }));

beforeEach(() => {
  state.pathname = "/admin";
  state.lang = "en";
  state.signedIn = true;
  state.admin = { userId: "fixture-admin", role: "admin" };
});

describe.each(["ar", "en"] as const)("admin navigation (%s)", (lang) => {
  beforeEach(() => {
    state.lang = lang;
  });

  it("partitions all 17 destinations into five primary and twelve additional links", () => {
    const desktop = hrefs(renderNav());
    const mobile = hrefs(renderNav(true));
    const bottom = hrefs(
      renderToStaticMarkup(createElement(AdminBottomNav, { lang }))
    );
    expect(desktop).toHaveLength(17);
    expect([...desktop].sort()).toEqual(
      ADMIN_NAV.map((item) => item.href).sort()
    );
    // Grouped rendering may change catalog order, but never membership.
    expect(bottom).toEqual(primary);
    expect(mobile).toHaveLength(12);
    expect(mobile.filter((href) => bottom.includes(href))).toEqual([]);
    expect([...mobile, ...bottom].sort()).toEqual([...desktop].sort());
    expect(new Set([...mobile, ...bottom]).size).toBe(17);
  });

  it("keeps the additional sections closed by default and labels the disclosure", () => {
    const html = renderNav(true);
    expect(html).toContain("<details>");
    expect(html).not.toMatch(/<details[^>]*\bopen/);
    expect(html).toContain("<summary");
    expect(html).toContain(
      lang === "ar" ? "المزيد من الأقسام" : "More sections"
    );
    for (const match of html.matchAll(/<a[^>]*class="([^"]+)"/g)) {
      expect(match[1].split(/\s+/)).toContain("min-h-11");
    }
    expect(renderNav()).not.toContain("<details");
  });

  it("marks only the matching nested mobile destination active", () => {
    state.pathname = "/admin/browser/session-fixture";
    const html = renderNav(true);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*href="\/admin\/browser"/);
    state.pathname = "/admin/browser-extra";
    expect(renderNav(true)).not.toContain('aria-current="page"');
  });

  it("keeps the primary bar safe area and nested route selection", () => {
    state.pathname = "/admin/users/fixture";
    const html = renderToStaticMarkup(createElement(AdminBottomNav, { lang }));
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain("env(safe-area-inset-bottom)");
    expect(html).toContain("lg:hidden");
  });

  it("places mobile navigation before content without removing desktop or bottom navigation", async () => {
    const html = renderToStaticMarkup(
      await AdminLayout({ children: "fixture-main-content" })
    );
    expect(html.indexOf("<header")).toBeLessThan(html.indexOf("<main"));
    expect(html).toMatch(/<header[^>]*lg:hidden/);
    expect(html).toMatch(/<aside[^>]*hidden[^>]*lg:block/);
    expect(html).toContain("fixture-main-content");
    expect(hrefs(html)).toHaveLength(34);
  });
});

it.each([null, { userId: "another-user", role: "admin" }])(
  "refuses missing or mismatched platform grant before mounting navigation",
  async (admin) => {
    state.admin = admin;
    const html = renderToStaticMarkup(
      await AdminLayout({ children: "private-content" })
    );
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("<nav");
    expect(html).not.toContain("private-content");
  }
);

it("redirects an unauthenticated visitor", async () => {
  state.signedIn = false;
  await expect(AdminLayout({ children: "private-content" })).rejects.toThrow(
    "redirect:/login"
  );
});

it("remounts the native disclosure after route navigation", async () => {
  const root = await createClientComponentRoot();
  try {
    await root.render(createElement(AdminNav, { lang: "en", mobile: true }));
    const first = requireFixture(
      root.container.find((node) => node.nodeName === "DETAILS")
    );
    first.setAttribute("open", "");
    state.pathname = "/admin/reports";
    await act(async () => {
      await root.render(createElement(AdminNav, { lang: "en", mobile: true }));
    });
    const next = requireFixture(
      root.container.find((node) => node.nodeName === "DETAILS")
    );
    expect(next).not.toBe(first);
    expect(next.getAttribute("open")).toBeNull();
  } finally {
    await root.unmount();
  }
});
