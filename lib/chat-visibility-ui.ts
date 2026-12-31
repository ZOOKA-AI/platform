export type ConversationVisibility = "private" | "public";

/** UI intent only: the existing legacy hook does not acknowledge persistence. */
export function requestConversationVisibility({
  next,
  isArabic,
  confirmPublic,
  request,
}: {
  next: ConversationVisibility;
  isArabic: boolean;
  confirmPublic: (message: string) => boolean;
  request: (next: ConversationVisibility) => void;
}): boolean {
  if (next === "public") {
    const warning = isArabic
      ? "قد يتمكن أي شخص معه رابط هذه المحادثة من قراءة محتواها. لا تشارك محادثة تتضمن بيانات حساسة. هل تريد جعلها عامة؟"
      : "Anyone with the link may be able to read this conversation. Do not share sensitive information. Make this conversation public?";
    if (!confirmPublic(warning)) {
      return false;
    }
  }

  request(next);
  return true; // Request dispatched, not a server acknowledgement.
}
