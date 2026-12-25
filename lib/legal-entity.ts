/**
 * Who is legally behind zooka-ai.com.
 *
 * These values are operational facts, not marketing: they must match the entity
 * Stripe pays out to and the address on the trade licence (owner-verified, #25).
 */
import { IDENTITY } from "./brand-identity.generated";

// The licensed identity is sealed (lib/brand-sealed.json) and unsealed at build time with
// BRAND_SEAL_KEY (scripts/unseal-identity.mjs), so the public repository holds ciphertext only.
// There is no plaintext fallback: a build without the key fails instead of publishing a guess.
const identity = IDENTITY as unknown as Record<string, unknown>;

function sealed(field: string): string {
  const value = identity[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Sealed identity is missing ${field}.`);
  }
  return value.trim();
}

function optional(field: string): string | null {
  const value = identity[field];
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

export const LEGAL_ENTITY_NAME: Record<"ar" | "en", string> = {
  ar: optional("legalNameAr") ?? sealed("legalNameEn"),
  en: sealed("legalNameEn"),
};

export const LEGAL_ADDRESS: Record<"ar" | "en", string> = {
  ar: optional("addressAr") ?? sealed("address"),
  en: sealed("address"),
};

/** Licensed contact number in E.164, and its grouped local display, from the sealed identity. */
export const SUPPORT_PHONE_E164: string | null = optional("phoneE164");
export const SUPPORT_PHONE_DISPLAY: string | null = (() => {
  const raw = optional("phoneDisplay");
  if (!raw) {
    return SUPPORT_PHONE_E164;
  }
  const digits = raw.replace(/\s/g, "");
  return /^\d{10}$/.test(digits)
    ? digits.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1 $2 $3")
    : raw;
})();

/** Monitored inbox for legal and billing requests (env override allowed). */
export const CONTACT_EMAIL =
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "info@zooka-ai.com";

/** Governing law for the terms and refund policy. */
export const GOVERNING_LAW: Record<"ar" | "en", string> = {
  ar: "قوانين دولة الإمارات العربية المتحدة، وتختص محاكم إمارة رأس الخيمة بأي نزاع.",
  en: "The laws of the United Arab Emirates; the courts of Ras Al Khaimah have jurisdiction over any dispute.",
};

export function fillLegalTokens(text: string, lang: "ar" | "en"): string {
  return text
    .replaceAll("[LEGAL_ENTITY_NAME]", LEGAL_ENTITY_NAME[lang])
    .replaceAll("[LEGAL_ADDRESS]", LEGAL_ADDRESS[lang])
    .replaceAll("[CONTACT_EMAIL]", CONTACT_EMAIL);
}
