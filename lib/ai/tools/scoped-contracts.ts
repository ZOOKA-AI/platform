import { z } from "zod";
import { bindingSchema } from "@/lib/ai/agent/route-scope";
export const id = z.string().uuid();
export const recordsInput = z
  .object({
    table: z.enum(["bookings", "orders", "invoices", "services"]),
    status: z
      .enum([
        "scheduled",
        "pending",
        "completed",
        "cancelled",
        "issued",
        "paid",
      ])
      .optional(),
    limit: z.number().int().min(1).max(20).default(5),
  })
  .strict();
export const bookingInput = z
  .object({ slotId: id, bookingId: id.optional() })
  .strict();
export const notificationInput = z
  .object({
    workflowEvent: z.enum(["booking_notification", "request_followup"]),
    bookingId: id,
  })
  .strict();
export const actionInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("booking"), input: bookingInput }).strict(),
  z
    .object({ kind: z.literal("notification"), input: notificationInput })
    .strict(),
]);
export const decisionInput = z
  .object({ actionId: id, decision: z.enum(["confirm", "cancel"]) })
  .strict();
export const sourceInput = z.discriminatedUnion("provider", [
  z
    .object({
      provider: z.literal("quranenc"),
      key: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
      surah: z.number().int().min(1).max(114),
      ayah: z.number().int().min(1).max(286),
    })
    .strict(),
  z
    .object({
      provider: z.literal("hadeethenc"),
      language: z.string().regex(/^[a-z]{2,3}(?:-[a-zA-Z]{2,8})?$/),
      id: z.string().regex(/^[1-9]\d{0,9}$/),
    })
    .strict(),
  z
    .object({
      provider: z.literal("islamhouse"),
      language: z.string().regex(/^[a-z]{2,3}$/),
      id: z.string().regex(/^[1-9]\d{0,9}$/),
    })
    .strict(),
]);
export const slotsInput = z.object({ serviceId: id }).strict();
export const knowledgeInput = z
  .object({ limit: z.number().int().min(1).max(20).default(5) })
  .strict();
export const summaryInput = z
  .object({
    items: z
      .array(
        z
          .object({
            label: z.enum(["request", "next_step"]),
            value: z.string().min(1).max(160),
          })
          .strict()
      )
      .min(1)
      .max(5),
  })
  .strict();
const date = z.iso.datetime({ offset: true });
export const ownedRows = z
  .array(
    z
      .object({
        owner: bindingSchema.omit({ sessionId: true }),
        id,
        status: z.enum([
          "scheduled",
          "pending",
          "completed",
          "cancelled",
          "issued",
          "paid",
        ]),
        createdAt: date,
        slotId: id.optional(),
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional(),
        amountMinor: z
          .number()
          .int()
          .nonnegative()
          .max(Number.MAX_SAFE_INTEGER)
          .optional(),
      })
      .strict()
  )
  .max(20);
export const serviceRows = z
  .array(
    z
      .object({
        id,
        title: z.string().min(1).max(160),
        active: z.literal(true),
      })
      .strict()
  )
  .max(20);
export const slotRow = z
  .object({ id, serviceId: id, startsAt: date, endsAt: date })
  .strict()
  .refine((v) => Date.parse(v.endsAt) > Date.parse(v.startsAt));
export const slotRows = z.array(slotRow).max(20);
export const proposalSchema = z
  .object({
    actionId: id,
    expiresAt: date,
    action: actionInput,
    binding: bindingSchema,
  })
  .strict();
export const decisionResult = z
  .object({ status: z.enum(["completed", "cancelled", "failed", "unknown"]) })
  .strict();
export const sourceCardSchema = z
  .object({
    source: z.enum(["QuranEnc.com", "HadeethEnc.com", "IslamHouse.com"]),
    title: z.string().min(1),
    version: z.string().min(1).optional(),
    url: z.url(),
    sections: z.array(z.string()),
  })
  .strict()
  .superRefine((v, ctx) => {
    const u = new URL(v.url);
    if (
      u.protocol !== "https:" ||
      u.hostname.toLowerCase() !== v.source.toLowerCase() ||
      u.username ||
      u.password ||
      u.port ||
      (v.source === "QuranEnc.com" && !v.version) ||
      (v.source === "IslamHouse.com" && v.sections.length !== 0)
    ) {
      ctx.addIssue({ code: "custom", message: "source attribution mismatch" });
    }
  });
export type Action = z.infer<typeof actionInput>;
export type SourceCard = z.infer<typeof sourceCardSchema>;
export type SourceInput = z.infer<typeof sourceInput>;
export type Card =
  | {
      kind: "records";
      title: string;
      records: Record<string, string | number | boolean | null>[];
    }
  | {
      kind: "confirmation";
      title: string;
      actionId: string;
      expiresAt: string;
      details: Record<string, string>;
    }
  | { kind: "source"; title: string; source: SourceCard }
  | {
      kind: "summary";
      title: string;
      items: { label: string; value: string }[];
    };
export type ScopeEvent =
  | { type: "status"; id: string; label: string; active: boolean }
  | { type: "card"; card: Card };
