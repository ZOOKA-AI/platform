import { existsSync, readdirSync, readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SiteFooter } from "@/components/site-footer";
import { CapabilityGrid } from "@/components/workspace-capabilities";
import { sectionsVisibleTo } from "@/lib/agent/platform-sections";
import {
  isStudioProviderNotReady,
  isWorkspaceNavigationPath,
  normalizeWorkspaceNavigationPath,
  normalizeWorkspacePins,
  primaryNavigationCenters,
  workspaceCapabilities,
  workspaceNavigation,
  workspaceNavigationFor,
} from "@/lib/navigation";
import { ORPHANS_WIDGET_PATH } from "@/lib/orphans/widget-route";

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

  it("keeps bookmarks and pinned tools without duplicating their destinations", () => {
    expect(
      normalizeWorkspacePins([
        "integrations-hub",
        "projects",
        "integrations",
        "automations",
        "n8n-admin",
        null,
      ])
    ).toEqual(["integrations", "projects", "n8n-admin"]);
    expect(
      workspaceNavigation
        .filter((item) => item.legacy)
        .map((item) => [item.legacy?.href, item.href])
    ).toEqual([
      ["/workspace/integrations", "/settings/integrations"],
      ["/workspace/automations", "/workspace/admin/n8n"],
    ]);
    for (const role of ["member", "admin", "owner"] as const) {
      const paths = workspaceNavigationFor(false, role).map(
        (item) => item.href
      );
      expect(
        paths.filter((path) => path === "/settings/integrations")
      ).toHaveLength(1);
      expect(paths).not.toContain("/workspace/integrations");
      expect(paths).not.toContain("/workspace/automations");
      expect(paths).toContain("/workspace/schedules");
      const n8n = workspaceNavigationFor(false, role).find(
        (item) => item.id === "n8n-admin"
      );
      const agentSection = sectionsVisibleTo({
        workspaceRole: role,
        isPlatformAdmin: false,
      }).find((item) => item.id === "n8n");
      expect(agentSection?.path).toBe(n8n?.href);
      expect(agentSection?.ar).toBe(n8n?.labelAr);
      expect(agentSection?.en).toBe(n8n?.labelEn);
      expect(
        paths.filter((path) => path === "/workspace/admin/n8n")
      ).toHaveLength(role === "member" ? 0 : 1);
    }
  });

  it.each(["ar", "en"] as const)(
    "distinguishes the read-only n8n admin view from scheduled tasks (%s)",
    (lang) => {
      for (const role of ["member", "admin", "owner"] as const) {
        const html = renderToStaticMarkup(
          createElement(CapabilityGrid, { lang, role, studioNotReady: false })
        );
        expect(html).toContain('href="/workspace/schedules"');
        expect(html).toContain(
          lang === "ar" ? "المهام المجدولة" : "Scheduled tasks"
        );
        expect(html).not.toContain('href="/workspace/automations"');
        if (role === "member") {
          expect(html).not.toContain('href="/workspace/admin/n8n"');
        } else {
          expect(html).toContain('href="/workspace/admin/n8n"');
          expect(html).toContain(
            lang === "ar" ? "إدارة n8n · للقراءة فقط" : "n8n admin · read-only"
          );
        }
      }
    }
  );

  it("links capability cards only to existing routes and provides Arabic and English labels", () => {
    expect(workspaceCapabilities.map((item) => item.id)).toEqual([
      "agents",
      "studio",
      "integrations",
      "projects",
      "documents",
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
    expect(
      isStudioProviderNotReady([{ provider: "another-provider", ready: false }])
    ).toBe(false);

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
    expect(
      english.match(/data-testid="capability-studio-not-ready"/g)
    ).toHaveLength(1);
    expect(english).toContain('href="/studio"');
    expect(english).toContain(">Agents</h2>");
    expect(english).toContain(">Studio</h2>");
    expect(english).toContain(">Settings</h2>");
    expect(arabic).toContain("معالجة الفيديو غير متاحة");
    expect(
      arabic.match(/data-testid="capability-studio-not-ready"/g)
    ).toHaveLength(1);
    expect(arabic).toContain('dir="rtl"');
    expect(ready).not.toContain("Video processing unavailable");
    expect(readyArabic).not.toContain("معالجة الفيديو غير متاحة");
    expect(ready).not.toContain('data-testid="capability-studio-not-ready"');
    expect(readyArabic).not.toContain(
      'data-testid="capability-studio-not-ready"'
    );
  });

  it("keeps app navigation off marketing routes", () => {
    expect(isWorkspaceNavigationPath("/")).toBe(true);
    expect(isWorkspaceNavigationPath("/workspace/projects")).toBe(true);
    expect(isWorkspaceNavigationPath("/pricing")).toBe(false);
    expect(isWorkspaceNavigationPath("/about")).toBe(false);
    expect(isWorkspaceNavigationPath(ORPHANS_WIDGET_PATH)).toBe(false);
    expect(
      workspaceNavigation.some(({ href }) => href === ORPHANS_WIDGET_PATH)
    ).toBe(false);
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
    expect(notifications?.labelEn).toContain("Chat tab");
  });
});

describe("no orphaned app pages", () => {
  it("every static workspace page is reachable from the unified navigation", () => {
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
    // These dedicated iframe entry points are delivered by their embedding sites.
    const embeddedRoutes = new Set(["/embed", ORPHANS_WIDGET_PATH]);
    const marketingRoutes = [
      "/about",
      "/ar",
      "/blog",
      "/compare",
      "/contact",
      "/cookies",
      "/developer",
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
        const relativePath = relative(appDirectory, file).split(sep).join("/");
        const route = relativePath
          .replace(/\/page\.tsx$/, "")
          .split("/")
          .filter(
            (segment) => !(segment.startsWith("(") && segment.endsWith(")"))
          )
          .join("/");
        return {
          file: relativePath,
          route: normalizeWorkspaceNavigationPath(route ? `/${route}` : "/"),
        };
      })
      .filter(
        ({ file, route }) =>
          !file.split("/").includes("(auth)") &&
          !embeddedRoutes.has(route) &&
          !route.split("/").some((segment) => segment.includes("[")) &&
          !marketingRoutes.some(
            (prefix) => route === prefix || route.startsWith(`${prefix}/`)
          )
      );
    // The two legacy redirects are exercised by workspace-route-redirects.test.ts.
    const hrefs = workspaceNavigation.flatMap((item) => [
      item.href.split(/[?#]/, 1)[0],
      ...(item.legacy ? [item.legacy.href] : []),
    ]);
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
    const { navigationSections, workspaceNavigation } = await import(
      "@/lib/navigation"
    );
    expect(navigationSections.map((s) => s.id)).toEqual([
      "chat",
      "skills",
      "agents",
      "integrations",
      "studio",
      "projects",
      "automation",
      "usage",
      "settings",
      "admin",
    ]);
    for (const s of navigationSections) {
      expect(s.icon).toBeTruthy();
    }
    const centers = new Set(navigationSections.map((s) => s.id));
    for (const item of workspaceNavigation) {
      expect(centers.has(item.section)).toBe(true);
    }
    // Both studios stay separate destinations inside the Studio center.
    const studio = workspaceNavigation
      .filter((i) => i.section === "studio")
      .map((i) => i.href);
    expect(studio).toEqual(
      expect.arrayContaining(["/studio", "/workspace/studio"])
    );
    // Admin entries live only in the admin center and are platform-admin gated.
    for (const i of workspaceNavigation.filter(
      (x) => x.href === "/admin" || x.href.startsWith("/workspace/admin/growth")
    )) {
      expect(i.section).toBe("admin");
    }
  });
});
