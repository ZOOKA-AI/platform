import { createElement, useContext } from "react";
import { SessionContext } from "next-auth/react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("next/font/google", () => ({
  Cairo: () => ({ variable: "font-cairo" }),
  Geist: () => ({ variable: "font-geist" }),
  Geist_Mono: () => ({ variable: "font-geist-mono" }),
}));

const navigation = vi.hoisted(() => ({ suspended: false, pathname: "/ar" }));
const language = vi.hoisted(() => ({ value: "ar" }));

vi.mock("next/navigation", () => ({
  usePathname: () => {
    if (navigation.suspended) {
      throw new Promise(() => {
        // A fallback pathname is intentionally unresolved during prerendering.
      });
    }
    return navigation.pathname;
  },
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (language.value === "en" ? { value: "en" } : undefined),
  }),
}));

import RootLayout from "@/app/layout";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";

function SessionProbe() {
  const session = useContext(SessionContext);
  return createElement(
    "span",
    null,
    session ? session.status : "no platform session"
  );
}

describe("root tooltip context during prerendering", () => {
  test("renders the global tunnel console without a sidebar provider", async () => {
    const html = renderToStaticMarkup(
      await RootLayout({ children: createElement("main", null, "Public page") })
    );

    expect(html).toContain('aria-label="Open tunnel console"');
    expect(html).toContain("Public page");
    expect(html).toContain('dir="rtl" lang="ar"');
  });

  test("keeps the page and footer renderable while the pathname suspends", async () => {
    navigation.suspended = true;
    try {
      const html = renderToStaticMarkup(
        await RootLayout({
          children: createElement(
            "main",
            null,
            "Blog page",
            createElement(SessionProbe),
            createElement(
              Tooltip,
              null,
              createElement(TooltipTrigger, null, "Blog tooltip")
            )
          ),
        })
      );

      expect(html).toContain("Blog page");
      expect(html).toContain("Blog tooltip");
      expect(html).toContain(">loading</span>");
      expect(html).toContain("<footer");
      expect(html).not.toContain('aria-label="Open tunnel console"');
    } finally {
      navigation.suspended = false;
    }
  });

  test.each([
    ["/orphansservice/assistant", true],
    ["/orphansservice/assistant/", true],
    ["/orphansservice/assistant-help", false],
  ] as const)("selects the shell for %s", async (pathname, embedded) => {
    navigation.pathname = pathname;
    try {
      const html = renderToStaticMarkup(
        await RootLayout({
          children: createElement(
            "main",
            null,
            "Page content",
            createElement(SessionProbe)
          ),
        })
      );
      expect(html).toContain("Page content");
      expect(html.includes("<footer")).toBe(!embedded);
      expect(html.includes("no platform session")).toBe(embedded);
      expect(html.includes('aria-label="Open tunnel console"')).toBe(!embedded);
    } finally {
      navigation.pathname = "/ar";
    }
  });

  test("provides tooltip context to page content as well as global controls", async () => {
    const html = renderToStaticMarkup(
      await RootLayout({
        children: createElement(
          Tooltip,
          null,
          createElement(TooltipTrigger, null, "Page tooltip")
        ),
      })
    );

    expect(html).toContain("Page tooltip");
    expect(html).toContain('aria-label="Open tunnel console"');
  });

  test("renders document language and direction from the request cookie", async () => {
    language.value = "en";
    try {
      const html = renderToStaticMarkup(
        await RootLayout({
          children: createElement("main", null, "English page"),
        })
      );

      expect(html).toContain('dir="ltr" lang="en"');
    } finally {
      language.value = "ar";
    }
  });
});
