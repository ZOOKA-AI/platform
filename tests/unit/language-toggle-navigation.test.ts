import {
  type EffectCallback as ReactEffectCallback,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement as ReactReactElement,
  useEffect as ReactUseEffect,
  useState as ReactUseState,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageToggle } from "@/components/language-toggle";

// Native ESM exports cannot be redefined by spyOn. Replace only these hooks
// through a hoisted module factory and retain the rest of React for JSX.
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useState: vi.fn(), useEffect: vi.fn() };
});
vi.mock("next/link", () => ({ default: "a" }));

type Lang = "ar" | "en";
interface ControlProps {
  href: string;
  hrefLang: Lang;
  "aria-label": string;
  onClick: (event: ReactMouseEvent<HTMLAnchorElement>) => void;
  onFocus: (event: ReactFocusEvent<HTMLAnchorElement>) => void;
  onMouseEnter: (event: ReactMouseEvent<HTMLAnchorElement>) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLAnchorElement>) => void;
}

let states: unknown[];
let cursor: number;
let mounted: boolean;
let effects: ReactEffectCallback[];
let location: {
  pathname: string;
  search: string;
  assign: ReturnType<typeof vi.fn>;
};

// Exercise the component's real handlers with explicit hook/browser boundaries.
// This does not simulate Next navigation, browser hydration, or a cookie jar.
beforeEach(() => {
  states = [];
  cursor = 0;
  mounted = false;
  effects = [];
  location = { pathname: "/register", search: "", assign: vi.fn() };
  vi.stubGlobal("window", { location });
  vi.stubGlobal("document", { cookie: "" });
  vi.mocked(ReactUseState).mockImplementation(((initial: unknown) => {
    const index = cursor++;
    if (!(index in states)) {
      states[index] = initial;
    }
    return [
      states[index],
      (value: unknown) => {
        states[index] = value;
      },
    ];
  }) as typeof ReactUseState);
  vi.mocked(ReactUseEffect).mockImplementation((effect) => {
    if (!mounted) {
      effects.push(effect);
    }
  });
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function render(lang: Lang): ReactReactElement<ControlProps> {
  cursor = 0;
  const element = LanguageToggle({ lang }) as ReactReactElement<ControlProps>;
  if (!mounted) {
    mounted = true;
    for (const effect of effects.splice(0)) {
      effect();
    }
    return render(lang);
  }
  return element;
}

function clickFor(
  element: ReactReactElement<ControlProps>,
  extra: Partial<ReactMouseEvent<HTMLAnchorElement>> = {}
) {
  const attributes = new Map([["href", element.props.href]]);
  const anchor = {
    setAttribute: (name: string, value: string) => {
      attributes.set(name, value);
    },
    getAttribute: (name: string) => attributes.get(name),
  };
  const event = {
    currentTarget: anchor as unknown as HTMLAnchorElement,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    ...extra,
    preventDefault: vi.fn(),
  };
  event.preventDefault.mockImplementation(() => {
    event.defaultPrevented = true;
  });
  return {
    anchor,
    event: event as unknown as ReactMouseEvent<HTMLAnchorElement>,
  };
}

const authDestinations = [
  { pathname: "/register", search: "?plan=pro" },
  {
    pathname: "/login",
    search: "?callbackUrl=%2Fworkspace%2Fprojects%3Fview%3Dlist&verify=success",
  },
];

describe("language control document navigation", () => {
  it.each(
    (["ar", "en"] as const).flatMap((lang) =>
      authDestinations.map((destination) => ({ lang, ...destination }))
    )
  )(
    "hard-navigates from $lang on $pathname with its query intact",
    ({ lang, pathname, search }) => {
      location.pathname = pathname;
      location.search = search;
      const element = render(lang);
      const { event, anchor } = clickFor(element);
      element.props.onClick(event);

      const target = lang === "ar" ? "en" : "ar";
      const expected =
        target === "en"
          ? `/en?next=${encodeURIComponent(pathname + search)}`
          : pathname + search;
      expect(event.defaultPrevented).toBe(true);
      expect(location.assign).toHaveBeenCalledTimes(1);
      expect(location.assign).toHaveBeenCalledWith(expected);
      expect(document.cookie).toContain(`zooka_lang=${target};`);
      expect(anchor.getAttribute("href")).toBe(expected);
      expect(element.props.hrefLang).toBe(target);
    }
  );

  it.each(["ar", "en"] as const)(
    "uses the active login URL when a persistent footer mounted on register (%s)",
    (lang) => {
      const element = render(lang);
      location.pathname = "/login";
      location.search = "?callbackUrl=%2Fworkspace%3Fview%3Dlist";
      const { event } = clickFor(element);
      element.props.onClick(event);

      const path = location.pathname + location.search;
      expect(location.assign).toHaveBeenCalledWith(
        lang === "ar" ? `/en?next=${encodeURIComponent(path)}` : path
      );
      expect(event.defaultPrevented).toBe(true);
    }
  );

  it.each(["onFocus", "onMouseEnter", "onContextMenu"] as const)(
    "refreshes a persistent footer href on %s without changing language",
    (handler) => {
      const element = render("ar");
      location.pathname = "/login";
      location.search = "?callbackUrl=%2Fworkspace";
      const { event, anchor } = clickFor(element);
      const listener = element.props[handler] as (event: unknown) => void;
      expect(typeof listener).toBe("function");
      listener(event);

      const expected = `/en?next=${encodeURIComponent(location.pathname + location.search)}`;
      expect(anchor.getAttribute("href")).toBe(expected);
      expect(render("ar").props.href).toBe(expected);
      expect(document.cookie).toBe("");
      expect(location.assign).not.toHaveBeenCalled();
    }
  );

  it.each(["ar", "en"] as const)(
    "retains app state in a root query (%s)",
    (lang) => {
      location.pathname = "/";
      location.search = "?prompt=hello%20world&mode=work";
      const element = render(lang);
      const { event } = clickFor(element);
      element.props.onClick(event);

      const path = location.pathname + location.search;
      expect(location.assign).toHaveBeenCalledWith(
        lang === "ar" ? `/en?next=${encodeURIComponent(path)}` : path
      );
    }
  );

  it.each([
    { lang: "en" as const, pathname: "/", href: "/ar", target: "ar" },
    { lang: "ar" as const, pathname: "/ar", href: "/", target: "en" },
    { lang: "ar" as const, pathname: "/", href: "/", target: "en" },
  ])(
    "offers $target on the bare $pathname landing",
    ({ lang, pathname, href, target }) => {
      location.pathname = pathname;
      const element = render(lang);
      expect(element.props.href).toBe(href);
      expect(element.props.hrefLang).toBe(target);
      const { event } = clickFor(element);
      element.props.onClick(event);
      expect(event.defaultPrevented).toBe(true);
      expect(location.assign).toHaveBeenCalledWith(href);
      expect(document.cookie).toContain(`zooka_lang=${target};`);
    }
  );

  it.each(["metaKey", "ctrlKey", "shiftKey", "altKey"] as const)(
    "preserves native %s activation with the active route href",
    (modifier) => {
      const element = render("ar");
      location.pathname = "/login";
      location.search = "?callbackUrl=%2Fworkspace";
      const { event, anchor } = clickFor(element, { [modifier]: true });
      element.props.onClick(event);
      expect(event.defaultPrevented).toBe(false);
      expect(location.assign).not.toHaveBeenCalled();
      expect(anchor.getAttribute("href")).toBe(
        `/en?next=${encodeURIComponent(location.pathname + location.search)}`
      );
    }
  );

  it.each([
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
  ])("keeps an unsafe current path local: %j", (pathname) => {
    location.pathname = pathname;
    const element = render("en");
    const { event } = clickFor(element);
    element.props.onClick(event);
    expect(location.assign).toHaveBeenCalledTimes(1);
    const destination = location.assign.mock.calls[0][0] as string;
    expect(new URL(destination, "https://preview.zooka.example").origin).toBe(
      "https://preview.zooka.example"
    );
  });

  it("does not change the cookie or navigate after a cancelled click", () => {
    const element = render("ar");
    const { event } = clickFor(element, { defaultPrevented: true });
    element.props.onClick(event);
    expect(document.cookie).toBe("");
    expect(location.assign).not.toHaveBeenCalled();
  });

  it("uses the active auth path before the mount effect has populated the href", () => {
    location.pathname = "/login";
    location.search = "?callbackUrl=%2Fworkspace";
    const element = LanguageToggle({
      lang: "ar",
    }) as ReactReactElement<ControlProps>;
    const { event } = clickFor(element);
    element.props.onClick(event);
    expect(location.assign).toHaveBeenCalledWith(
      `/en?next=${encodeURIComponent(location.pathname + location.search)}`
    );
    expect(event.defaultPrevented).toBe(true);
  });
});
