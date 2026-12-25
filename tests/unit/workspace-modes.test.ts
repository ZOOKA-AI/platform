import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { workspaceNavigation, workspaceNavigationFor } from "@/lib/navigation";
import {
  parseWorkspaceViewPreference,
  partitionWorkspaceViewNavigation,
  resolveWorkspaceViewMode,
  workspaceViewModes,
} from "@/lib/navigation/workspace-modes";

describe("workspace presentation modes", () => {
  it("defines exactly six labelled modes with existing navigation ids", () => {
    assert.deepEqual(
      workspaceViewModes.map((mode) => mode.id),
      ["chat", "robot", "developer", "studio", "automation", "business"]
    );
    const ids = new Set(workspaceNavigation.map((item) => item.id));
    for (const mode of workspaceViewModes) {
      assert.ok(mode.labelAr);
      assert.ok(mode.labelEn);
      assert.ok(mode.preferred.every((id) => ids.has(id)));
    }
  });

  it("fails safely to auto for invalid stored preferences", () => {
    for (const value of [null, {}, false, "", "admin", "__proto__", "AUTO"]) {
      assert.equal(parseWorkspaceViewPreference(value), "auto");
    }
    assert.equal(parseWorkspaceViewPreference("auto"), "auto");
    assert.equal(parseWorkspaceViewPreference("robot"), "robot");
  });

  it("honors a manual mode instead of a page suggestion", () => {
    const permitted = workspaceNavigationFor(false, "member");
    assert.equal(
      resolveWorkspaceViewMode("studio", "chat", permitted),
      "studio"
    );
  });

  it("suggests automatically only from an authorized active navigation item", () => {
    const permitted = workspaceNavigationFor(false, "member");
    assert.equal(
      resolveWorkspaceViewMode("auto", "schedules", permitted),
      "automation"
    );
    assert.equal(
      resolveWorkspaceViewMode("auto", "live-browser", permitted),
      "developer"
    );
    assert.equal(
      resolveWorkspaceViewMode("auto", "agents", permitted),
      "robot"
    );
    assert.equal(
      resolveWorkspaceViewMode("auto", "leads", permitted),
      "business"
    );
    assert.equal(
      resolveWorkspaceViewMode("auto", "media-studio", permitted),
      "studio"
    );
    assert.equal(
      resolveWorkspaceViewMode("auto", "n8n-admin", permitted),
      "chat"
    );
    assert.equal(
      resolveWorkspaceViewMode("auto", "unknown", permitted),
      "chat"
    );
  });

  it("never exposes a removed or unauthorized destination even when pinned", () => {
    const permitted = workspaceNavigationFor(false, "member");
    const { preferred, more } = partitionWorkspaceViewNavigation(
      "automation",
      permitted,
      ["n8n-admin", "admin-center", "unknown"]
    );
    const ids = [...preferred, ...more].map((item) => item.id);
    assert.ok(!ids.includes("n8n-admin"));
    assert.ok(!ids.includes("admin-center"));
    assert.ok(!ids.includes("unknown"));
  });

  it("preserves the original routes and permissions for every role and mode", () => {
    for (const role of ["member", "admin", "owner"] as const) {
      for (const isPlatformAdmin of [true, false]) {
        const permitted = workspaceNavigationFor(isPlatformAdmin, role);
        for (const mode of workspaceViewModes) {
          const { preferred, more } = partitionWorkspaceViewNavigation(
            mode.id,
            permitted
          );
          const combined = [...preferred, ...more];
          assert.equal(combined.length, permitted.length);
          assert.equal(
            new Set(combined.map((item) => item.id)).size,
            permitted.length
          );
          assert.ok(combined.every((item) => permitted.includes(item)));
          assert.deepEqual(
            combined.map((item) => item.href).sort(),
            permitted.map((item) => item.href).sort()
          );
        }
      }
    }
  });

  it("does not modify navigation array and preserves permitted pin precedence", () => {
    const permitted = workspaceNavigationFor(false, "member");
    const before = permitted.slice();
    const { preferred } = partitionWorkspaceViewNavigation("chat", permitted, [
      "settings",
      "settings",
      "chat",
    ]);
    assert.deepEqual(
      preferred.slice(0, 2).map((item) => item.id),
      ["settings", "chat"]
    );
    assert.deepEqual(permitted, before);
  });

  it("handles a workspace with no authorized destinations", () => {
    assert.deepEqual(
      partitionWorkspaceViewNavigation("robot", [], ["agents"]),
      {
        preferred: [],
        more: [],
      }
    );
    assert.equal(resolveWorkspaceViewMode("auto", "agents", []), "chat");
  });
});
