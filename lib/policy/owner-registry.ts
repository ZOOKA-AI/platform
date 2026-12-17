import { z } from "zod";
import ownerPolicy from "../../policy/owner-policy.json";

const order = {
  id: z.string().regex(/^OP-\d{4}-\d{2}-\d{2}-\d{2}$/),
  summary: z.string().trim().min(1),
  source: z.string().trim().min(1),
  decided: z.iso.date(),
};

const policy = z.discriminatedUnion("key", [
  z.strictObject({
    ...order,
    key: z.literal("paid_checkout"),
    value: z.enum(["closed", "open"]),
  }),
  z.strictObject({
    ...order,
    key: z.literal("paid_generation"),
    value: z.enum(["disabled", "approved"]),
  }),
]);

const registry = z.strictObject({
  $comment: z.string().optional(),
  version: z.literal(1),
  policies: z
    .array(policy)
    .length(2)
    .refine(
      (entries) =>
        new Set(entries.map((entry) => entry.key)).size === 2 &&
        new Set(entries.map((entry) => entry.id)).size === 2,
      "Each required policy must occur exactly once with a unique order ID."
    ),
});

export function parseOwnerPolicy(input: unknown) {
  return registry.safeParse(input);
}

const loaded = parseOwnerPolicy(ownerPolicy);

export function checkoutDecision(input = loaded): "closed" | "open" {
  if (!input.success) {
    return "closed";
  }
  const decision = input.data.policies.find(
    (entry) => entry.key === "paid_checkout"
  );
  return decision?.value ?? "closed";
}

export function paidGenerationDecision(
  input = loaded
): "disabled" | "approved" {
  if (!input.success) {
    return "disabled";
  }
  return (
    input.data.policies.find((entry) => entry.key === "paid_generation")
      ?.value ?? "disabled"
  );
}
