import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parse } from "postcss";
import {
  Children,
  createElement,
  Fragment,
  isValidElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compile } from "tailwindcss";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MOBILE_BREAKPOINT } from "@/hooks/use-mobile";
import { requireTestFixture } from "./require-test-fixture";

const state = vi.hoisted(() => ({
  pathname: "/workspace/home",
  lang: "ar" as "ar" | "en",
  setOpenMobile: vi.fn(),
}));

vi.mock("next/navigation", () => ({ usePathname: () => state.pathname }));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({ lang: state.lang }),
}));
vi.mock("@/components/ui/sidebar", () => ({
  useSidebar: () => ({ setOpenMobile: state.setOpenMobile }),
}));

import { AdminBottomNav } from "@/components/admin/admin-bottom-nav";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";

let css: Awaited<ReturnType<typeof compile>>;

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  const theme = readFileSync(require.resolve("tailwindcss/theme.css"), "utf8");
  css = await compile(`${theme}\n@tailwind utilities;`);
});

beforeEach(() => {
  state.pathname = "/workspace/home";
  state.lang = "ar";
  vi.clearAllMocks();
});

function markup() {
  return renderToStaticMarkup(
    createElement(MobileBottomNav, { isPlatformAdmin: false, role: "member" })
  );
}

// Resolve the CSS that Tailwind actually generates, rather than equating a
// class name with a width. This catches a gap when the sidebar breakpoint moves.
function hiddenAt(classNames: string, width: number) {
  const hiddenClasses = classNames
    .split(/\s+/)
    .filter((name) => /(^|:)hidden$/.test(name));
  return hiddenClasses.some((name) => {
    if (name === "hidden") {
      return true;
    }
    const selector = `.${name.replaceAll(":", "\\:")}`;
    const rule = parse(css.build([name])).nodes.find(
      (node) => node.type === "rule" && node.selector === selector
    );
    const media = rule
      ?.toString()
      .match(/@media \(width >= ([\d.]+)(rem|px)\)/);
    if (!media) {
      throw new Error(`Unsupported responsive display rule: ${name}`);
    }
    const minWidth = Number(media[1]) * (media[2] === "rem" ? 16 : 1);
    return width >= minWidth;
  });
}

describe("workspace navigation below the docked-sidebar breakpoint", () => {
  it.each([
    "/settings/integrations",
    "/workspace/integrations",
    "/workspace/integrations/tiktok",
  ])(
    "keeps one canonical Integrations link active on %s in both languages",
    (pathname) => {
      state.pathname = pathname;
      for (const lang of ["ar", "en"] as const) {
        state.lang = lang;
        const html = markup();
        const links =
          html.match(
            /<a[^>]*data-testid="mobile-center-integrations"[^>]*>/g
          ) ?? [];
        expect(links).toHaveLength(1);
        expect(links[0]).toContain('href="/settings/integrations"');
        expect(links[0]).toContain('aria-current="page"');
      }
    }
  );

  it.each([390, 767, 768, 884, 1023, 1024, 1440])(
    "keeps the navigation and its reserved space available at %ipx until the desktop sidebar takes over",
    (width) => {
      const html = markup();
      const navClasses = html.match(/<nav[^>]*class="([^"]+)"/)?.[1];
      const spacerClasses = html.match(
        /<div aria-hidden="true" class="([^"]+)"/
      )?.[1];
      expect(navClasses).toBeTruthy();
      expect(spacerClasses).toBeTruthy();
      const desktopSidebarVisible = width >= MOBILE_BREAKPOINT;
      expect(hiddenAt(requireTestFixture(navClasses), width)).toBe(
        desktopSidebarVisible
      );
      expect(hiddenAt(requireTestFixture(spacerClasses), width)).toBe(
        desktopSidebarVisible
      );
    }
  );

  it("More opens the shared mobile sidebar", () => {
    const buttons: { onClick?: () => void }[] = [];
    function visit(node: ReactNode) {
      Children.forEach(node, (child) => {
        if (
          !isValidElement<{ children?: ReactNode; onClick?: () => void }>(child)
        ) {
          return;
        }
        if (child.type === "button") {
          buttons.push(child.props);
        }
        visit(child.props.children);
      });
    }
    visit(MobileBottomNav({ isPlatformAdmin: false, role: "member" }));
    expect(buttons).toHaveLength(1);
    buttons[0].onClick?.();
    expect(state.setOpenMobile).toHaveBeenCalledExactlyOnceWith(true);
  });

  it.each(["/admin", "/admin/", "/admin/users", "/admin/users/example"])(
    "leaves the dedicated admin bar as the only fixed navigation on %s",
    (pathname) => {
      state.pathname = pathname;
      for (const lang of ["ar", "en"] as const) {
        state.lang = lang;
        const html = renderToStaticMarkup(
          createElement(
            Fragment,
            null,
            createElement(AdminBottomNav, { lang }),
            createElement(MobileBottomNav, {
              isPlatformAdmin: true,
              role: "owner",
            })
          )
        );
        expect(html.match(/<nav\b/g)).toHaveLength(1);
        for (const href of [
          "/admin",
          "/admin/users",
          "/admin/agents",
          "/admin/integrations",
          "/admin/security",
        ]) {
          expect(html).toContain(`href="${href}"`);
        }
        expect(html).not.toContain('data-testid="mobile-tools-link"');
        expect(html).not.toContain('data-testid="mobile-center-');
        expect(html).not.toContain('<div aria-hidden="true"');
      }
    }
  );

  it.each(["/admin", "/admin/users"])(
    "keeps an exit path for a member denied access to %s",
    (pathname) => {
      state.pathname = pathname;
      const html = markup();
      expect(html.match(/<nav\b/g)).toHaveLength(1);
      expect(html).toContain('href="/workspace/home"');
      expect(html).toContain('data-testid="mobile-tools-link"');
      expect(html).not.toContain('href="/admin/users"');
    }
  );

  it.each([
    "/workspace",
    "/workspace/home",
    "/workspace/admin/growth",
    "/workspace/base44",
    "/settings/account",
    "/dashboard/studio",
  ])("preserves the shared mobile navigation on %s", (pathname) => {
    state.pathname = pathname;
    const html = markup();
    expect(html.match(/<nav\b/g)).toHaveLength(1);
    expect(html).toContain('data-testid="mobile-tools-link"');
    expect(html).toContain('data-testid="mobile-center-integrations"');
    expect(html).toContain('<div aria-hidden="true"');
  });

  it.each(["/", "/chat/test-chat", "/pricing", "/about"])(
    "does not cover the composer or public content on %s",
    (pathname) => {
      state.pathname = pathname;
      expect(markup()).toBe("");
    }
  );
});
