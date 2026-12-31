import { expect, test, vi } from "vitest";
import { materialiseDueSchedules } from "@/lib/agents/schedule";

const fixture = vi.hoisted(() => ({
  schedule: {} as Record<string, unknown>,
  values: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/db/queries", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => [fixture.schedule],
          }),
        }),
      }),
    }),
    insert: () => ({
      values: fixture.values.mockImplementation(() => ({
        onConflictDoNothing: () => ({
          returning: async () => [{ id: "materialised-task" }],
        }),
      })),
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          returning: async () => [{ id: "fixture-schedule" }],
        }),
      }),
    }),
  },
}));

test.each([
  {
    tool: "load_skill",
    instruction: "Run load_skill qa-scope.",
    payload: { tool: "load_skill", name: "qa-scope" },
  },
  {
    tool: "load_skill",
    instruction: "Run load_skill design,writing.",
    payload: { tool: "load_skill", names: ["design", "writing"] },
  },
  {
    tool: "load_skill",
    instruction: "Run load_skill bad--name.",
    payload: { tool: "load_skill" },
  },
  {
    tool: "load_skill",
    instruction: "Run load_skill design or load_skill writing.",
    payload: { tool: "load_skill" },
  },
  {
    tool: "load_skill",
    instruction: "Run load_skill design,design.",
    payload: { tool: "load_skill" },
  },
  {
    tool: "github_repo_inspect",
    instruction: "Run load_skill qa-scope.",
    payload: { tool: "github_repo_inspect" },
  },
])("materialises $tool with payload from $instruction", async (item) => {
  fixture.values.mockClear();
  const now = new Date("2026-12-31T01:02:00Z");
  const actorUserId = "11111111-1111-4111-8111-111111111111";
  fixture.schedule = {
    id: "fixture-schedule",
    organizationId: "fixture-org",
    title: "Scheduled fixture",
    instruction: item.instruction,
    tool: item.tool,
    actorUserId,
    cronExpression: "0 * * * *",
    timezone: "UTC",
    nextRunAt: new Date("2026-12-31T01:00:00Z"),
  };

  await expect(materialiseDueSchedules({ now })).resolves.toEqual({
    created: 1,
    advanced: 1,
    skipped: 0,
  });
  expect(fixture.values).toHaveBeenCalledOnce();
  expect(fixture.values).toHaveBeenCalledWith(
    expect.objectContaining({
      actorUserId,
      scheduleId: "fixture-schedule",
      payload: item.payload,
    })
  );
});
