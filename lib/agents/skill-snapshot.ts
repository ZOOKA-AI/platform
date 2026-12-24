import "server-only";

import { z } from "zod";
import { skillBundleNames, skillName } from "@/lib/workspace/skills/validation";

const singleSnapshot = z.object({
  name: skillName,
  instructions: z.string().max(16_000),
});

export const skillSnapshotSchema = z.union([
  singleSnapshot,
  z
    .object({ skills: z.array(singleSnapshot).min(2).max(10) })
    .refine(
      ({ skills }) =>
        skillBundleNames.safeParse(skills.map(({ name }) => name)).success &&
        skills.reduce(
          (total, { instructions }) => total + instructions.length,
          0
        ) <= 32_000
    ),
]);

export type SkillSnapshot = z.infer<typeof skillSnapshotSchema>;

export function parseSkillSnapshot(evidence: unknown): SkillSnapshot | null {
  if (typeof evidence !== "string") {
    return null;
  }
  try {
    const value = JSON.parse(evidence);
    if (value?.tool !== "load_skill") {
      return null;
    }
    const parsed = skillSnapshotSchema.safeParse(value.result);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function completedSkillSnapshot(
  task: { status: string; evidence?: unknown },
  execution: { tool?: string | null; status: string } | null
): SkillSnapshot | null {
  if (
    task.status !== "completed" ||
    execution?.status !== "succeeded" ||
    execution.tool !== "load_skill"
  ) {
    return null;
  }
  return parseSkillSnapshot(task.evidence);
}
