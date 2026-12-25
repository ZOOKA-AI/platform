import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import { workspaceNavigation } from "@/lib/navigation";
import {
  revealWorkspaceViewPanel,
  WORKSPACE_VIEW_HOME_ANCHOR,
  WORKSPACE_VIEW_HOME_HREF,
} from "@/lib/navigation/workspace-modes";

describe("chat-first workspace view entry", () => {
  it("uses the existing Workspace Home route and one same-origin fragment", () => {
    const home = workspaceNavigation.find((item) => item.id === "home");
    assert.ok(home);
    assert.equal(WORKSPACE_VIEW_HOME_ANCHOR, "workspace-view");
    assert.equal(
      WORKSPACE_VIEW_HOME_HREF,
      `${home.href}#${WORKSPACE_VIEW_HOME_ANCHOR}`
    );
  });

  it("reveals only the exact target fragment, never an unrelated destination", () => {
    const details = { open: false };
    for (const hash of [
      "",
      "#other",
      "#workspace-view-more",
      "#Workspace-View",
    ]) {
      assert.equal(revealWorkspaceViewPanel(hash, details), false);
      assert.equal(details.open, false);
    }
    assert.equal(revealWorkspaceViewPanel("#workspace-view", details), true);
    assert.equal(details.open, true);
  });

  it("does not close an open panel or fail if the scoped panel is not mounted", () => {
    const details = { open: true };
    assert.equal(revealWorkspaceViewPanel("#other", details), false);
    assert.equal(details.open, true);
    assert.equal(revealWorkspaceViewPanel("#workspace-view", null), false);
  });

  it("keeps one mobile and desktop entry inside the existing guest guard", () => {
    const header = readFileSync("components/chat-header.tsx", "utf8");
    const block = header.slice(
      header.indexOf("{!isGuest && ("),
      header.indexOf("{(!open || windowWidth < 768)")
    );
    assert.equal(
      (block.match(/data-testid="workspace-view-entry"/g) ?? []).length,
      1
    );
    assert.ok(block.includes('className="size-11 shrink-0"'));
    assert.ok(!block.includes("md:hidden"));
    assert.ok(block.includes("href={WORKSPACE_VIEW_HOME_HREF}"));
    assert.ok(block.includes("aria-label={toolsLabel}"));
    assert.ok(block.includes("prefetch={false}"));
    assert.ok(block.includes('<LayoutGrid aria-hidden="true"'));
    assert.ok(
      header.includes(
        "{!isReadonly && !isGuest && <ConnectorStatusPanel chatId={chatId} />}"
      )
    );
  });

  it("opens the QR scanner by document navigation to load its camera policy", () => {
    const panel = readFileSync(
      "components/workspace-view-home-panel.tsx",
      "utf8"
    );
    assert.match(panel, /<a\s+[^>]*href="\/workspace\/agents#qr-center"[^>]*>/);
  });

  it("matches the anchor with native details and cleans up the hash listener", () => {
    const panel = readFileSync(
      "components/workspace-view-home-panel.tsx",
      "utf8"
    );
    assert.ok(panel.includes("id={WORKSPACE_VIEW_HOME_ANCHOR}"));
    assert.ok(panel.includes("ref={panelRef}"));
    assert.ok(
      panel.includes(
        "revealWorkspaceViewPanel(window.location.hash, panelRef.current)"
      )
    );
    assert.ok(
      panel.includes('window.addEventListener("hashchange", revealFromLink)')
    );
    assert.ok(
      panel.includes('window.removeEventListener("hashchange", revealFromLink)')
    );
    // No change to workspace/guest scope or local-only preference storage.
    assert.ok(panel.includes("if (!key || props.isGuest || !props.role)"));
    assert.ok(
      panel.includes(
        "workspaceViewStorageKey(props.userId, props.organizationId)"
      )
    );
  });
});
