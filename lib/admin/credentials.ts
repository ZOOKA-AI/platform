import "server-only";

import { z } from "zod";

const status = z.enum([
  "live",
  "dead",
  "blocked",
  "missing",
  "not_a_secret",
  "unused",
]);
const shortText = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\p{N} .:_/-]+$/u);
const credentialEntry = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
  service: shortText,
  storage: z.enum(["vault", "environment", "provider", "unconfigured"]),
  scopes: z.array(shortText).max(30),
  expiry: z.iso.date().nullable(),
  last_verified: z.iso.datetime({ offset: true }).nullable(),
  status,
});
const snapshot = z.strictObject({
  generated_at: z.iso.datetime({ offset: true }),
  entries: z.array(credentialEntry).min(1).max(200),
});
const secretShape =
  /(?:\b(?:sk_(?:live|test)_|rk_(?:live|test)_|sbp_|gh[pousr]_|github_pat_|xox[baprs]-|AIza)[A-Za-z0-9_-]{8,}|\beyJ[A-Za-z0-9_-]{10,}\.|\b\d{8,10}:[A-Za-z0-9_-]{30,}|^[A-Za-z0-9_-]{40,}$)/i;

export type CredentialEntry = z.infer<typeof credentialEntry>;
type Snapshot = z.infer<typeof snapshot>;

export function readCredentialRegistry(
  raw = process.env.ZOOKA_CREDENTIAL_STATUS_SNAPSHOT
): Snapshot | null {
  if (!raw || raw.length > 100_000) {
    return null;
  }

  try {
    const result = snapshot.safeParse(JSON.parse(raw));
    if (!result.success) {
      return null;
    }
    const { entries } = result.data;
    if (new Set(entries.map((entry) => entry.id)).size !== entries.length) {
      return null;
    }
    if (
      entries.some((entry) =>
        [entry.id, entry.service, ...entry.scopes].some((value) =>
          secretShape.test(value)
        )
      )
    ) {
      return null;
    }
    return result.data;
  } catch {
    return null;
  }
}

export const STATUS_LABELS: Record<
  CredentialEntry["status"],
  { ar: string; en: string }
> = {
  live: { ar: "عمل عند التحقق", en: "Working at last check" },
  dead: { ar: "رفض المصادقة", en: "Authentication rejected" },
  blocked: { ar: "محجوب", en: "Blocked" },
  missing: { ar: "غير موجود", en: "Missing" },
  not_a_secret: {
    ar: "بيانات غير صالحة للاعتماد",
    en: "Invalid credential metadata",
  },
  unused: { ar: "غير مستخدم", en: "Unused" },
};
