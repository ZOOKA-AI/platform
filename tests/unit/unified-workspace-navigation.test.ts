import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SiteFooter } from "@/components/site-footer";
import { CapabilityGrid } from "@/components/workspace-capabilities";
import {
  isStudioProviderNotReady,
  isWorkspaceNavigationPath,
  normalizeWorkspaceNavigationIds,
  normalizeWorkspaceNavigationPath,
  primaryNavigationCenters,
  workspaceCapabilities,
  workspaceNavigation,
  workspaceNavigationFor,
} from "@/lib/navigation";

describe("unified workspace navigation", () => {
  it("uses the same ordered source for the sidebar and the mobile bar", () => {
    const sidebar = readFileSync(
      resolve(process.cwd(), "components/app-sidebar.tsx"),
      "utf8"
    );
    const mobile = readFileSync(
      resolve(process.cwd(), "components/mobile-bottom-nav.tsx"),
      "utf8"
    );

    expect(sidebar).toContain('from "@/lib/navigation"');
    expect(sidebar).toContain("workspaceNavigation");
    expect(mobile).toContain('from "@/lib/navigation"');
    expect(mobile).toContain("primaryNavigationCenters(isPlatformAdmin, role)");
    expect(
      primaryNavigationCenters(false, "member").map((center) => center.id)
    ).toEqual(["chat", "skills", "agents", "integrations"]);
    expect(
      primaryNavigationCenters(false, "member").map((center) => center.href)
    ).toEqual([
      "/",
      "/workspace/skills",
      "/workspace/agents",
      "/settings/integrations",
    ]);
    expect(workspaceNavigation.slice(0, 4).map((item) => item.href)).toEqual([
      "/workspace/home",
      "/",
      "/workspace/agents",
      "/studio",
    ]);
  });

  it.each(["owner", "admin", "member", undefined] as const)("keeps one canonical integration center in navigation for %s", (role) => {
    const items = workspaceNavigationFor(false, role).filter((item) =>
      item.href === "/workspace/integrations" || item.href === "/settings/integrations"
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "integrations", href: "/settings/integrations", capability: true, section: "integrations" });
    expect(primaryNavigationCenters(false, role).find((item) => item.id === "integrations")?.href).toBe("/settings/integrations");
  });

  it("normalizes old pins without losing ordering or unrelated shortcuts", () => {
    expect(normalizeWorkspaceNavigationIds(["projects", "integrations-hub", "skills", "integrations", "projects"])).toEqual(["projects", "integrations", "skills"]);
  });

  it("keeps legacy integration pages in the same navigation center without swallowing similar paths", () => {
    expect(normalizeWorkspaceNavigationPath("/workspace/integrations")).toBe("/settings/integrations");
    expect(normalizeWorkspaceNavigationPath("/workspace/integrations/tiktok")).toBe("/settings/integrations/tiktok");
    for (const path of ["/settings/integrations", "/workspace/integrations-other", "/admin/integrations", "/studio/integrations"]) {
      expect(normalizeWorkspaceNavigationPath(path)).toBe(path);
    }
  });

  it("links capability cards only to existing routes and provides Arabic and English labels", () => {
    expect(workspaceCapabilities.map((item) => item.id)).toEqual([
      "agents",
      "studio",
      "integrations",
      "projects",
      "documents",
      "automations",
      "schedules",
      "browser",
      "usage",
      "settings",
    ]);

    for (const item of workspaceCapabilities) {
      expect(item.workspaceOnly).toBe(true);
      expect(item.labelAr).toBeTruthy();
      expect(item.labelEn).toBeTruthy();
      const route = item.href.slice(1);
      const pageExists =
        existsSync(resolve(process.cwd(), "app/(chat)", route, "page.tsx")) ||
        existsSync(resolve(process.cwd(), "app", route, "page.tsx")) ||
        (item.href === "/studio" &&
          existsSync(
            resolve(process.cwd(), "app/studio/[[...section]]/page.tsx")
          ));
      expect(pageExists, item.href).toBe(true);
    }

    expect(
      workspaceNavigation.find((item) => item.id === "studio")
    ).toMatchObject({ href: "/studio", capability: true });
    expect(
      workspaceNavigation.find((item) => item.id === "workspace-studio")
    ).toMatchObject({ href: "/workspace/studio" });
  });

  it("shows a bilingual video-processing availability badge only when local ffmpeg reports not ready", () => {
    const providers = [{ provider: "local-ffmpeg", ready: false }];
    expect(isStudioProviderNotReady(providers)).toBe(true);
    expect(
      isStudioProviderNotReady([{ provider: "local-ffmpeg", ready: true }])
    ).toBe(false);
    expect(isStudioProviderNotReady(undefined)).toBe(false);
    expect(isStudioProviderNotReady([{ provider: "another-provider", ready: false }])).toBe(false);

    const english = renderToStaticMarkup(
      createElement(CapabilityGrid, { lang: "en", studioNotReady: true })
    );
    const arabic = renderToStaticMarkup(
      createElement(CapabilityGrid, { lang: "ar", studioNotReady: true })
    );
    const ready = renderToStaticMarkup(
      createElement(CapabilityGrid, { lang: "en", studioNotReady: false })
    );

    const readyArabic = renderToStaticMarkup(
      createElement(CapabilityGrid, { lang: "ar", studioNotReady: false })
    );

    expect(english).toContain("Video processing unavailable");
    expect(english.match(/data-testid="capability-studio-not-ready"/g)).toHaveLength(1);
    expect(english).toContain('href="/studio"');
    expect(english).toContain(">Agents</h2>");
    expect(english).toContain(">Studio</h2>");
    expect(english).toContain(">Settings</h2>");
    expect(arabic).toContain("معالجة الفيديو غير متاحة");
    expect(arabic.match(/data-testid="capability-studio-not-ready"/g)).toHaveLength(1);
    expect(arabic).toContain('dir="rtl"');
    expect(ready).not.toContain("Video processing unavailable");
    expect(readyArabic).not.toContain("معالجة الفيديو غير متاحة");
    expect(ready).not.toContain('data-testid="capability-studio-not-ready"');
    expect(readyArabic).not.toContain('data-testid="capability-studio-not-ready"');
  });

  it("keeps app navigation off marketing routes", () => {
    expect(isWorkspaceNavigationPath("/")).toBe(true);
    expect(isWorkspaceNavigationPath("/workspace/projects")).toBe(true);
    expect(isWorkspaceNavigationPath("/pricing")).toBe(false);
    expect(isWorkspaceNavigationPath("/about")).toBe(false);
  });

  it("links the public status page through the bilingual site footer", () => {
    for (const [lang, label] of [
      ["ar", "حالة الموقع"],
      ["en", "Web status"],
    ] as const) {
      const footer = renderToStaticMarkup(
        createElement(SiteFooter, { lang, year: 2026 })
      );
      expect(footer).toContain('href="/status"');
      expect(footer).toContain(`>${label}</a>`);
    }
    expect(isWorkspaceNavigationPath("/status")).toBe(false);
  });

  it("only exposes the admin center to a platform admin and marks notifications unavailable", () => {
    expect(
      workspaceNavigationFor(false).some((item) => item.id === "admin-center")
    ).toBe(false);
    expect(
      workspaceNavigationFor(true).some((item) => item.href === "/admin")
    ).toBe(true);
    expect(
      workspaceNavigation.find((item) => item.id === "admin-center")
    ).toMatchObject({ href: "/admin", platformAdminOnly: true });

    expect(
      workspaceNavigationFor(false, "member").some(
        (item) => item.id === "n8n-admin"
      )
    ).toBe(false);
    expect(
      workspaceNavigationFor(false, "owner").some(
        (item) => item.id === "n8n-admin"
      )
    ).toBe(true);

    const notifications = workspaceNavigation.find(
      (item) => item.id === "notifications"
    );
    expect(notifications?.href).toBe("/settings#notifications");
    expect(notifications?.labelEn).toContain("Not ready");
  });
});

describe("no orphaned app pages", () => {
  it("every non-marketing static app page is reachable from the unified navigation", () => {
    const appDirectory = resolve(process.cwd(), "app");
    const pageFiles = (directory: string): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = resolve(directory, entry.name);
        return entry.isDirectory()
          ? pageFiles(path)
          : entry.name === "page.tsx"
            ? [path]
            : [];
      });
    const marketingRoutes = [
      "/about",
      "/ar",
      "/blog",
      "/compare",
      "/contact",
      "/cookies",
      "/developer",
      "/embed",
      "/lp",
      "/partners",
      "/pricing",
      "/privacy",
      "/privacy-policy",
      "/refund",
      "/status",
      "/terms",
      "/videos",
    ];
    const routes = pageFiles(appDirectory)
      .map((file) => {
        const relativePath = file.slice(appDirectory.length + 1);
        const route = relativePath
          .replace(/\/page\.tsx$/, "")
          .split("/")
          .filter(
            (segment) => !(segment.startsWith("(") && segment.endsWith(")"))
          )
          .join("/");
        return { file: relativePath, route: normalizeWorkspaceNavigationPath(route ? `/${route}` : "/") };
      })
      .filter(
        ({ file, route }) =>
          !file.split("/").includes("(auth)") &&
          !route.split("/").some((segment) => segment.includes("[")) &&
          !marketingRoutes.some(
            (prefix) => route === prefix || route.startsWith(`${prefix}/`)
          )
      );
    const hrefs = workspaceNavigation.map(
      (item) => item.href.split(/[?#]/, 1)[0]
    );
    const missing = routes
      .filter(
        ({ route }) =>
          !hrefs.some(
            (href) =>
              route === href ||
              (href !== "/" &&
                href !== "/workspace" &&
                href !== "/settings" &&
                route.startsWith(`${href}/`))
          )
      )
      .map(({ route }) => route);
    const ids = workspaceNavigation.map((item) => item.id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(missing).toEqual([]);
  });
});

describe("ten centers", () => {
  it("navigation is grouped into exactly the ten approved centers, each with an icon", async () => {
    const { navigationSections, workspaceNavigation } = await import("@/lib/navigation");
    expect(navigationSections.map((s) => s.id)).toEqual([
      "chat", "skills", "agents", "integrations", "studio", "projects", "automation", "usage", "settings", "admin",
    ]);
    for (const s of navigationSections) expect(s.icon).toBeTruthy();
    const centers = new Set(navigationSections.map((s) => s.id));
    for (const item of workspaceNavigation) expect(centers.has(item.section)).toBe(true);
    // Both studios stay separate destinations inside the Studio center.
    const studio = workspaceNavigation.filter((i) => i.section === "studio").map((i) => i.href);
    expect(studio).toEqual(expect.arrayContaining(["/studio", "/workspace/studio"]));
    // Admin entries live only in the admin center and are platform-admin gated.
    for (const i of workspaceNavigation.filter((x) => x.href === "/admin" || x.href.startsWith("/workspace/admin/growth"))) {
      expect(i.section).toBe("admin");
    }
  });
});
