import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { actionForTool, requiresHumanApproval } from "@/lib/agent/permissions";

import {
  buildRegistry,
  readAdConnectorIds,
  readConnectorIds,
  readOAuthIds,
  readProviders,
  readTokenProviderIds,
  renderMarkdown,
  STAGED_TOOL_FILES,
} from "../../scripts/integrations/registry-report.mjs";

/**
 * Providers that are declared on purpose without an in-code connect path.
 * `google_ads` runs through the Ryze connection the owner disabled, and `n8n`
 * authenticates with a workspace secret instead of a stored integration token.
 * Everything else without a path must still be `coming_soon`.
 */
const DECLARED_WITHOUT_PATH = new Set(["google_ads", "n8n"]);

describe("integration registry", () => {
  const registry = buildRegistry();

  test("reads every declared provider exactly once", () => {
    const ids = readProviders().map((row: { id: string }) => row.id);
    expect(ids.length).toBe(42);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id: string) => /^[a-z][a-z0-9_]*$/.test(id))).toBe(true);
  });

  test("keeps the committed registry in sync with the code", () => {
    const committed = readFileSync(
      join(process.cwd(), "docs/INTEGRATION_REGISTRY.md"),
      "utf8"
    );
    expect(committed).toBe(renderMarkdown(registry));
  });

  test("never declares an available provider without a connect path", () => {
    const offenders = registry.rows.filter(
      (row: { status: string; paths: string[]; id: string }) =>
        row.paths.length === 0 &&
        row.status === "available" &&
        !DECLARED_WITHOUT_PATH.has(row.id)
    );
    expect(offenders.map((row: { id: string }) => row.id)).toEqual([]);
  });

  test("counts the real connector surfaces", () => {
    expect(readConnectorIds().size).toBe(10);
    expect(readAdConnectorIds().size).toBe(10);
    expect(readTokenProviderIds().size).toBe(10);
    expect(readOAuthIds().size).toBe(5);
  });

  test("registers document readback as a read, separate from the two write tools", () => {
    expect(registry.tools.get("document-tools")).toBe(1);
    expect(actionForTool("readDocument")).toBe("READ");
    expect(requiresHumanApproval("readDocument")).toBe(false);
    expect(actionForTool("createDocument")).toBe("CREATE");
    expect(actionForTool("updateDocument")).toBe("UPDATE");
  });

  test("every agent tool file is accounted for", () => {
    const tools = registry.tools;
    expect(tools.size).toBeGreaterThan(0);
    const total = [...tools.values()].reduce((sum, count) => sum + count, 0);
    // GitHub now has five additional read tools and one approved batch-write tool.
    expect(tools.get("github")).toBe(13);
    expect(tools.get("scoped-services")).toBe(7);
    expect(total).toBe(105);
    const staged = [...tools.entries()]
      .filter(([name]) => STAGED_TOOL_FILES.has(name))
      .reduce((sum, [, count]) => sum + count, 0);
    expect(staged).toBe(7);
    expect(total - staged).toBe(98);
    // Do not silently advertise the staged scope as active in the existing chat handler.
    const route = readFileSync(
      join(process.cwd(), "app/(chat)/api/chat/route.ts"),
      "utf8"
    );
    expect(route).not.toContain("createScopedServiceTools");
    expect(route).not.toContain("scoped-services");
  });
});
