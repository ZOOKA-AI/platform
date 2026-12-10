import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import {
  buildRegistry,
  readAdConnectorIds,
  readConnectorIds,
  readOAuthIds,
  readProviders,
  readTokenProviderIds,
  readToolCoverage,
  renderMarkdown,
} from "../../scripts/integrations/registry-report.mjs";
import { actionForTool } from "@/lib/agent/permissions";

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
    expect(ids.length).toBe(41);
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
    expect(readConnectorIds().size).toBe(9);
    expect(readAdConnectorIds().size).toBe(10);
    expect(readTokenProviderIds().size).toBe(10);
    expect(readOAuthIds().size).toBe(5);
  });

  test("every agent tool file is accounted for", () => {
    const { tools, helpers } = registry;
    const scanned = readToolCoverage();
    expect([...tools.keys(), ...helpers.keys()].sort()).toEqual([...scanned.keys()].sort());
    expect([...helpers.keys()]).toEqual(["focus", "orphans-workflow-authority", "workflow-notification"]);
    expect([...helpers.keys()].every((name) => scanned.get(name) === 0)).toBe(true);
    const total = [...tools.values()].reduce((sum, count) => sum + count, 0);
    expect(tools.get("github")).toBe(13);
    expect(total).toBe(104);
    expect(tools.size).toBe(38);
    expect(registry.rows.find(({ id }) => id === "n8n")?.tools).toBe(4);
  });

  test("matches each documented route registration and tool approval policy at runtime", async () => {
    const { createPlatformTools } = await import("@/lib/ai/tools");
    const unexpectedIo = async (): Promise<never> => {
      throw new Error("Registry introspection must not run tools or fetch data");
    };
    const account = {
      organizationId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
      chatId: "33333333-3333-4333-8333-333333333333",
    };
    const toolsByScope = {
      "/": createPlatformTools({ ...account, routeScope: "/" }),
      "/orphansservice": createPlatformTools({
        ...account,
        routeScope: "/orphansservice",
        orphansRunner: { transaction: unexpectedIo },
        authority: {
          ...account,
          routeScope: "/orphansservice",
          canUse: unexpectedIo,
          readSecret: unexpectedIo,
          n8nCredentials: unexpectedIo,
          verifiedCostEvidence: unexpectedIo,
          claim: unexpectedIo,
          receipt: unexpectedIo,
          accept: unexpectedIo,
          runDb: unexpectedIo,
          mcpServers: new Map(),
        },
      }),
    };
    for (const [scope, liveTools] of Object.entries(toolsByScope)) {
      const registered = registry.scopedTools.filter(({ routes }) => routes.includes(scope));
      expect(Object.keys(liveTools).sort()).toEqual(registered.map(({ name }) => name).sort());
      for (const [name, definition] of Object.entries(liveTools)) {
        const documented = registered.find((tool) => tool.name === name);
        expect(documented?.action).toBe(actionForTool(name));
        expect(Boolean(definition.needsApproval)).toBe(documented?.action !== "READ");
      }
    }
  });
});
