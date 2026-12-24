/**
 * Longest single message a user can send. It was 2,000 characters, which refused ordinary
 * task briefs (a pasted spec or log is routinely 3-6k). The cost ceiling does not move: the
 * request-wide MAX_CONTENT_CHARS budget in the chat schema (60k) still bounds what one request
 * can send to the model, so a longer message cannot multiply spend.
 */
export const MAX_CHAT_TEXT_LENGTH = 8000;
/** The counter turns amber from here, before the limit is reached. */
export const CHAT_TEXT_WARNING_LENGTH = 6500;
export const CHAT_TEXT_TOO_LONG = "chat_text_too_long";

export function chatTextLimitMessage(lang: "ar" | "en") {
  return lang === "ar"
    ? `الرسالة أطول من الحد المسموح (${MAX_CHAT_TEXT_LENGTH} حرف). قسّمها إلى رسائل أقصر.`
    : `This message exceeds the ${MAX_CHAT_TEXT_LENGTH}-character limit. Split it into shorter messages.`;
}

/** Counter state for the input: hidden while short, then a warning, then over the limit. */
export function chatTextCounterState(
  length: number
): "hidden" | "normal" | "warning" | "over" {
  if (length > MAX_CHAT_TEXT_LENGTH) {
    return "over";
  }
  if (length >= CHAT_TEXT_WARNING_LENGTH) {
    return "warning";
  }
  if (length >= 1000) {
    return "normal";
  }
  return "hidden";
}
