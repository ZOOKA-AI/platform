import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderScope: async () => new Map(),
}));
vi.mock("@/lib/db/queries", () => ({ db: {} }));
vi.mock("@/lib/db/tenant-context", () => ({ commanderActiveDb: () => null }));

const { readinessLabel } = await import("@/components/operational-skills");
const { passesFromRows } = await import("@/lib/skills/skill-runs");
const { OPS_SKILLS, skillReadiness } = await import("@/lib/skills/ops-catalog");
const { argumentsFromText } = await import("@/lib/agents/scheduler");

describe("readiness labels never overstate", () => {
  test("each status has its own words", () => {
    expect(readinessLabel({ status: "OPERATIONAL" }, "ar")).toContain(
      "نجح تشغيل حقيقي"
    );
    expect(
      readinessLabel(
        { status: "TESTING", reason: "no_passing_test_recorded" },
        "ar"
      )
    ).toContain("لم يُسجَّل تشغيل ناجح");
    expect(
      readinessLabel({ status: "NOT_READY", missingTools: ["x"] }, "en")
    ).toBe("Not ready");
  });

  test("platform-audit is OPERATIONAL only with a recorded pass", () => {
    const skill = OPS_SKILLS.find((s) => s.id === "platform-audit");
    expect(skill).toBeDefined();
    const tools = new Set(skill?.requiredTools);
    if (!skill) {
      return;
    }
    expect(skillReadiness(skill, tools, null).status).toBe("TESTING");
    expect(skillReadiness(skill, tools, new Date()).status).toBe("OPERATIONAL");
    expect(skillReadiness(skill, new Set(), new Date()).status).toBe(
      "NOT_READY"
    );
  });
});

describe("a pass is read only from a skill_run summary", () => {
  test("keeps the newest pass per skill and ignores other summaries", () => {
    const newer = new Date("2026-12-10T10:00:00Z");
    const older = new Date("2026-12-09T10:00:00Z");
    const passes = passesFromRows([
      {
        summary: "[platform-audit] Platform Audit: 4/4 steps passed.",
        finishedAt: newer,
      },
      {
        summary: "[platform-audit] Platform Audit: 4/4 steps passed.",
        finishedAt: older,
      },
      { summary: "no prefix here", finishedAt: newer },
      { summary: "[Bad Id] x", finishedAt: newer },
      { summary: "[db-security-audit] ok", finishedAt: null },
    ]);
    expect([...passes.keys()]).toEqual(["platform-audit"]);
    expect(passes.get("platform-audit")).toEqual(newer);
  });
});

describe("skill_run arguments come from the task text", () => {
  test("a named skill is parsed with a read-only mode", () => {
    const args = argumentsFromText("skill_run", {
      title: "Weekly audit",
      instruction: "skill_run platform-audit",
    } as never);
    expect(args).toMatchObject({
      skillId: "platform-audit",
      mode: "read_only",
    });
  });

  test("no name, or two names, yields no skill", () => {
    expect(
      argumentsFromText("skill_run", {
        title: "t",
        instruction: "run skill_run",
      } as never)
    ).toEqual({});
    expect(
      argumentsFromText("skill_run", {
        title: "t",
        instruction: "skill_run a-b skill_run c-d",
      } as never)
    ).toEqual({});
  });
});
