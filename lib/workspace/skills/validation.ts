import { z } from "zod";

export const skillName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const skillBundleNames = z
  .array(skillName)
  .min(2)
  .max(10)
  .refine(
    (names) => new Set(names).size === names.length,
    "Skills must be unique."
  );

export function loadSkillArgumentsFromText(
  text: string
): Record<string, string | string[]> {
  const matches = [
    ...text.matchAll(
      /\bload_skill[ \t]+([a-z0-9-]+(?:,[a-z0-9-]+)*)(?![a-zA-Z0-9_,-])/g
    ),
  ];
  if (matches.length !== 1) {
    return {};
  }
  const names = matches[0][1].split(",");
  if (names.length === 1 && skillName.safeParse(names[0]).success) {
    return { name: names[0] };
  }
  return skillBundleNames.safeParse(names).success ? { names } : {};
}

const skillFields = {
  description: z.string().trim().min(1).max(2000),
  instructions: z.string().trim().min(1).max(16_000),
  enabled: z.boolean(),
};

export const createSkillBody = z
  .object({
    name: skillName,
    description: skillFields.description,
    instructions: skillFields.instructions,
    enabled: skillFields.enabled.optional(),
  })
  .strict();

export const patchSkillBody = z
  .object({
    name: skillName.optional(),
    description: skillFields.description.optional(),
    instructions: skillFields.instructions.optional(),
    enabled: skillFields.enabled.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);
