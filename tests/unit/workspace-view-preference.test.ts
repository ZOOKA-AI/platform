import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { workspaceNavigationFor } from "@/lib/navigation";
import { workspaceViewModes } from "@/lib/navigation/workspace-modes";
import {
  loadWorkspaceViewPreference,
  saveWorkspaceViewPreference,
  workspaceHomeView,
  workspaceViewStorageKey,
} from "@/lib/navigation/workspace-view-preference";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

describe("scoped workspace home view", () => {
  it("returns no key for missing account or workspace scope", () => {
    assert.equal(workspaceViewStorageKey(null, "org"), null);
    assert.equal(workspaceViewStorageKey("account", ""), null);
    assert.equal(workspaceViewStorageKey(" ", "org"), null);
  });

  it("persists exactly one mode per account and workspace without collisions", () => {
    const storage = memoryStorage();
    const a = workspaceViewStorageKey("a", "org");
    const b = workspaceViewStorageKey("b", "org");
    const c = workspaceViewStorageKey("a", "org2");
    const d = workspaceViewStorageKey("a:foo", "org");
    const e = workspaceViewStorageKey("a", "foo:org");
    assert.ok(a && b && c && d && e);
    assert.notEqual(d, e);
    assert.equal(
      saveWorkspaceViewPreference(a, "studio", () => storage),
      true
    );
    assert.equal(
      saveWorkspaceViewPreference(b, "automation", () => storage),
      true
    );
    assert.equal(
      saveWorkspaceViewPreference(c, "business", () => storage),
      true
    );
    assert.equal(
      loadWorkspaceViewPreference(a, () => storage),
      "studio"
    );
    assert.equal(
      loadWorkspaceViewPreference(b, () => storage),
      "automation"
    );
    assert.equal(
      loadWorkspaceViewPreference(c, () => storage),
      "business"
    );
    assert.equal(
      loadWorkspaceViewPreference(d, () => storage),
      "auto"
    );
    assert.equal(storage.getItem(a), "studio");
  });

  it("defaults to auto for corrupted or absent browser storage", () => {
    const storage = memoryStorage();
    storage.setItem("key", "platform-admin");
    assert.equal(
      loadWorkspaceViewPreference("key", () => storage),
      "auto"
    );
    assert.equal(
      loadWorkspaceViewPreference("other", () => storage),
      "auto"
    );
  });

  it("continues to work when a browser denies obtaining or writing storage", () => {
    const denied = () => {
      throw new Error("storage blocked");
    };
    assert.equal(loadWorkspaceViewPreference("key", denied), "auto");
    assert.equal(saveWorkspaceViewPreference("key", "robot", denied), false);
    assert.equal(
      saveWorkspaceViewPreference("key", "robot", () => ({
        setItem: denied,
      })),
      false
    );
  });

  it("keeps guests and unresolved roles out of the shortcut panel", () => {
    const guest = workspaceHomeView({
      activeNavigationId: "home",
      canUseAgentMode: true,
      isGuest: true,
      role: "owner",
      preference: "automation",
    });
    const noRole = workspaceHomeView({
      activeNavigationId: "home",
      canUseAgentMode: true,
      isGuest: false,
      role: null,
      preference: "automation",
    });
    assert.deepEqual(guest.shortcuts, []);
    assert.deepEqual(noRole.shortcuts, []);
  });

  it("takes every displayed href from the canonical role-filtered registry", () => {
    for (const role of ["member", "admin", "owner"] as const) {
      const permitted = workspaceNavigationFor(false, role);
      for (const preference of workspaceViewModes.map((mode) => mode.id)) {
        for (const canUseAgentMode of [false, true]) {
          const result = workspaceHomeView({
            activeNavigationId: "home",
            canUseAgentMode,
            isGuest: false,
            role,
            preference,
          });
          assert.equal(result.mode, preference);
          assert.ok(result.shortcuts.every((item) => permitted.includes(item)));
          const ids = result.shortcuts.map((item) => item.id);
          assert.ok(!ids.includes("admin-center"));
          assert.ok(!ids.includes("base44"));
          if (role === "member") {
            assert.ok(!ids.includes("n8n-admin"));
          }
          if (!canUseAgentMode) {
            assert.ok(!ids.includes("work-assistant"));
          }
        }
      }
    }
  });

  it("shows different destinations for different views using original URLs", () => {
    const common = {
      activeNavigationId: "home",
      canUseAgentMode: true,
      isGuest: false,
      role: "member" as const,
    };
    const studio = workspaceHomeView({ ...common, preference: "studio" });
    const business = workspaceHomeView({ ...common, preference: "business" });
    assert.equal(studio.shortcuts[0]?.href, "/studio");
    assert.equal(business.shortcuts[0]?.href, "/workspace/launch");
    assert.notDeepEqual(studio.shortcuts, business.shortcuts);
    const auto = workspaceHomeView({ ...common, preference: "auto" });
    assert.equal(auto.mode, "chat");
  });

  it("shows read-only n8n entry only to workspace admins/owners", () => {
    const common = {
      activeNavigationId: "home",
      canUseAgentMode: true,
      isGuest: false,
      preference: "automation" as const,
    };
    const member = workspaceHomeView({ ...common, role: "member" });
    const owner = workspaceHomeView({ ...common, role: "owner" });
    assert.equal(
      member.shortcuts.find((item) => item.id === "n8n-admin"),
      undefined
    );
    const n8n = owner.shortcuts.find((item) => item.id === "n8n-admin");
    assert.equal(n8n?.href, "/workspace/admin/n8n");
    assert.ok(n8n?.labelEn.includes("read-only"));
  });
});
