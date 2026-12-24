import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AGENT_SCOPES,
  DEFAULT_AGENT_SCOPES,
} from "@/lib/agents/command-center";

describe("agent least privilege by default", () => {
  it("a new agent gets only task read/claim/report and heartbeat", () => {
    expect([...DEFAULT_AGENT_SCOPES].sort()).toEqual([
      "heartbeat",
      "task:claim",
      "task:read",
      "task:report",
    ]);
  });
  it("never defaults to deployment, decision or approval scopes", () => {
    for (const scope of [
      "deployment:write",
      "decision:write",
      "approval:request",
    ]) {
      expect(DEFAULT_AGENT_SCOPES).not.toContain(scope);
    }
    for (const scope of DEFAULT_AGENT_SCOPES) {
      expect(AGENT_SCOPES).toContain(scope);
    }
  });
  it("registerAgent no longer falls back to every scope", () => {
    const src = readFileSync("lib/agents/command-center.ts", "utf8");
    const register = src.slice(
      src.indexOf("export async function registerAgent"),
      src.indexOf("export async function registerAgent") + 900
    );
    expect(register).not.toContain("[...AGENT_SCOPES]");
    expect(register).toContain("[...DEFAULT_AGENT_SCOPES]");
  });
});
