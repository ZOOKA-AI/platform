/**
 * Helpers for the chat upload route, kept framework-free so they can be unit
 * tested without a Next.js runtime.
 */

export const MAX_KNOWLEDGE_UPLOAD_BYTES = 64 * 1024;
export function decodeKnowledgeText(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return text.trim() && !/\p{Cc}/u.test(text.replace(/[\t\n\r]/g, ""))
      ? text
      : null;
  } catch {
    return null;
  }
}
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Largest image returned inline as a data URL when Blob storage refuses it. */
export const INLINE_FALLBACK_MAX_BYTES = 128 * 1024;

/**
 * Only PNG and JPEG: the chat API (`app/(chat)/api/chat/schema.ts`) accepts
 * exactly these two media types, so anything else would upload and then fail.
 */
export interface DetectedImage {
  contentType: "image/png" | "image/jpeg";
  extension: "png" | "jpg";
}

function startsWith(bytes: Uint8Array, signature: number[], offset = 0) {
  if (bytes.length < offset + signature.length) {
    return false;
  }
  return signature.every((value, index) => bytes[offset + index] === value);
}

/** Identifies an image by its magic bytes. Returns null for anything else. */
export function detectImageType(bytes: Uint8Array): DetectedImage | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { contentType: "image/png", extension: "png" };
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return { contentType: "image/jpeg", extension: "jpg" };
  }
  return null;
}

/**
 * Produces a storage-safe file name: no directories, no traversal, only a
 * conservative character set, bounded length, and the extension that matches
 * the detected content (never the one the browser claimed).
 */
export function safeUploadName(original: string, extension: string) {
  const base = (original.split(/[\\/]/).pop() ?? "")
    .replace(/\.[^.]*$/, "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return `${base || "image"}.${extension}`;
}

export type UploadErrorCode =
  | "unauthorized"
  | "bad_request"
  | "missing"
  | "too_large"
  | "text_too_large"
  | "invalid_text"
  | "document_unavailable"
  | "unsupported_type"
  | "storage_unavailable";

const MESSAGES: Record<UploadErrorCode, { ar: string; en: string }> = {
  unauthorized: {
    ar: "سجّل الدخول أولاً لرفع الملفات.",
    en: "Sign in to upload files.",
  },
  bad_request: {
    ar: "تعذّر قراءة الملف المرفوع.",
    en: "The uploaded file could not be read.",
  },
  missing: { ar: "لم يتم اختيار ملف.", en: "No file was selected." },
  too_large: {
    ar: "حجم الصورة أكبر من 5 ميجابايت.",
    en: "The image is larger than 5 MB.",
  },
  text_too_large: {
    ar: "الحد الأقصى للمستند النصي 64 كيلوبايت.",
    en: "Text documents must be 64 KB or smaller.",
  },
  document_unavailable: {
    ar: "تعذّر حفظ المستند في مساحة العمل.",
    en: "The document could not be saved in this workspace.",
  },
  invalid_text: {
    ar: "اختر ملف TXT أو Markdown غير فارغ بترميز UTF-8.",
    en: "Choose a non-empty UTF-8 TXT or Markdown file.",
  },
  unsupported_type: {
    ar: "مرفقات الشات المدعومة حاليًا: صور PNG وJPEG. ارفع المستندات النصية من قسم معرفة مساحة العمل.",
    en: "Chat attachments support PNG and JPEG images. Upload text documents through workspace knowledge.",
  },
  storage_unavailable: {
    ar: "التخزين غير متاح الآن. جرّب صورة أصغر من 128 كيلوبايت أو أعد المحاولة لاحقًا.",
    en: "Storage is unavailable right now. Try an image under 128 KB or retry later.",
  },
};

export function uploadErrorMessage(code: UploadErrorCode, request: Request) {
  const cookie = request.headers.get("cookie") ?? "";
  const lang = /(?:^|;\s*)zooka_lang=en(?:;|$)/.test(cookie) ? "en" : "ar";
  return MESSAGES[code][lang];
}
