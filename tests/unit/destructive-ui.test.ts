import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";

const source = (path: string) =>
  readFileSync(join(process.cwd(), path), "utf8");

test("destructive workspace actions use a localized confirmation dialog", () => {
  const confirmation = source("components/confirm-destructive-action.tsx");
  assert.match(confirmation, /AlertDialogTrigger asChild/);
  assert.match(confirmation, /dir=\{isArabic \? "rtl" : "ltr"\}/);
  assert.match(confirmation, /bg-destructive text-destructive-foreground/);

  for (const path of [
    "components/project-console.tsx",
    "components/oauth-connection-control.tsx",
    "components/token-connection-control.tsx",
    "components/google-drive-connection-control.tsx",
    "components/n8n-connection-control.tsx",
    "components/tiktok-connection-panel.tsx",
    "components/mcp-keys-manager.tsx",
  ]) {
    assert.match(source(path), /ConfirmDestructiveAction/);
  }
});

test("sidebar history labels follow the active language", () => {
  const history = source("components/sidebar-history.tsx");
  const item = source("components/sidebar-history-item.tsx");

  assert.match(history, /isArabic \? "اليوم" : "Today"/);
  assert.match(history, /isArabic \? "أمس" : "Yesterday"/);
  assert.match(item, /isArabic \? "حذف" : "Delete"/);
});
