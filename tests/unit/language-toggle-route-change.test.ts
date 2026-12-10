import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageToggle } from "@/components/language-toggle";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useState: vi.fn(), useEffect: vi.fn() };
});
vi.mock("next/link", () => ({
  default: ({
    prefetch: _prefetch,
    ...props
  }: React.ComponentProps<"a"> & { prefetch?: boolean }) =>
    React.createElement("a", props),
}));

const route = vi.hoisted(() => ({
  pathname: "/workspace/billing",
  searchParams: new URLSearchParams(),
  suspended: null as "pathname" | "search" | null,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => {
    if (route.suspended === "pathname") throw new Promise(() => {});
    return route.pathname;
  },
  useSearchParams: () => {
    if (route.suspended === "search") throw new Promise(() => {});
    return route.searchParams;
  },
}));

type Lang = "ar" | "en";
type LinkProps = {
  href: string;
  hrefLang: Lang;
  children?: React.ReactNode;
};

let states: unknown[];
let setters: ((value: unknown) => void)[];
let dependencies: (React.DependencyList | undefined)[];
let effects: React.EffectCallback[];
let cursor: number;
let dirty: boolean;
let location: { pathname: string; search: string; assign: ReturnType<typeof vi.fn> };

beforeEach(() => {
  states = [];
  setters = [];
  dependencies = [];
  effects = [];
  cursor = 0;
  dirty = false;
  route.pathname = "/workspace/billing";
  route.searchParams = new URLSearchParams();
  route.suspended = null;
  location = { pathname: route.pathname, search: "", assign: vi.fn() };
  vi.stubGlobal("window", { location });
  vi.stubGlobal("document", { cookie: "" });

  vi.mocked(React.useState).mockImplementation(
    ((initial: unknown) => {
      const index = cursor++;
      if (!(index in states)) states[index] = initial;
      setters[index] ??= (value: unknown) => {
        if (!Object.is(states[index], value)) {
          states[index] = value;
          dirty = true;
        }
      };
      return [states[index], setters[index]];
    }) as typeof React.useState
  );
  vi.mocked(React.useEffect).mockImplementation((effect, nextDependencies) => {
    const index = cursor++;
    const previous = dependencies[index];
    if (
      !previous ||
      !nextDependencies ||
      previous.length !== nextDependencies.length ||
      nextDependencies.some((value, i) => !Object.is(value, previous[i]))
    ) {
      effects.push(effect);
      dependencies[index] = nextDependencies;
    }
  });
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

// Keep the same component state while Next's mocked pathname/query changes.
// Run its real descendant effects without invoking click, hover or focus. This
// is a hook-boundary regression, not a browser/router integration test.
function renderPersistentToggle(lang: Lang) {
  function visit(node: React.ReactNode) {
    React.Children.forEach(node, (child) => {
      if (!React.isValidElement<{ children?: React.ReactNode }>(child)) return;
      if (typeof child.type === "function") {
        visit((child.type as React.FunctionComponent)(child.props));
      } else {
        visit(child.props.children);
      }
    });
  }

  for (let pass = 0; pass < 5; pass++) {
    dirty = false;
    cursor = 0;
    effects = [];
    const element = LanguageToggle({ lang }) as React.ReactElement<LinkProps>;
    visit(element.props.children);
    for (const effect of effects) effect();
    if (!dirty) return element;
  }
  throw new Error("Language toggle effects did not settle");
}

function navigate(pathname: string, search = "") {
  route.pathname = pathname;
  route.searchParams = new URLSearchParams(search);
  location.pathname = pathname;
  location.search = search;
}

function expectedHref(lang: Lang, path: string) {
  return lang === "ar" ? `/en?next=${encodeURIComponent(path)}` : path;
}

describe("persistent footer language link after client navigation", () => {
  it.each(["ar", "en"] as const)(
    "follows billing → usage → pricing before any interaction (%s)",
    (lang) => {
      for (const pathname of ["/workspace/billing", "/workspace/usage", "/pricing"]) {
        navigate(pathname);
        expect(renderPersistentToggle(lang).props.href).toBe(
          expectedHref(lang, pathname)
        );
      }
      expect(document.cookie).toBe("");
      expect(location.assign).not.toHaveBeenCalled();
    }
  );

  it.each(["ar", "en"] as const)(
    "tracks query-only changes without losing their original encoding (%s)",
    (lang) => {
      for (const search of ["?plan=pro", "?plan=business&source=team%20space"]) {
        navigate("/pricing", search);
        expect(renderPersistentToggle(lang).props.href).toBe(
          expectedHref(lang, "/pricing" + search)
        );
      }
      expect(document.cookie).toBe("");
      expect(location.assign).not.toHaveBeenCalled();
    }
  );

  it("follows a route restored by back navigation", () => {
    for (const pathname of ["/workspace/billing", "/pricing", "/workspace/billing"]) {
      navigate(pathname);
      expect(renderPersistentToggle("ar").props.href).toBe(
        expectedHref("ar", pathname)
      );
    }
  });

  it.each(["pathname", "search"] as const)(
    "keeps the crawlable link visible while %s suspends during prerendering",
    (suspended) => {
      route.suspended = suspended;
      const html = renderToStaticMarkup(
        React.createElement(LanguageToggle, { lang: "ar" })
      );
      expect(html).toContain('href="/"');
      expect(html).toMatch(/href[Ll]ang="en"/);
      expect(html).toContain(">English");
      expect(document.cookie).toBe("");
      expect(location.assign).not.toHaveBeenCalled();
    }
  );
});
