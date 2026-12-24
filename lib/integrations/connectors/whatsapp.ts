/** The saved credential and the read-only WhatsApp probe must accept exactly the same formats. */
export function parseWhatsAppCredential(raw: string) {
  const [phoneNumberId, token, wabaId, ...extra] = raw
    .split("|")
    .map((part) => part.trim());
  if (
    !/^\d+$/.test(phoneNumberId ?? "") ||
    !token ||
    extra.length ||
    (wabaId !== undefined && !/^\d+$/.test(wabaId))
  ) {
    throw new Error(
      "Expected PHONE_NUMBER_ID|TOKEN with an optional numeric WABA_ID."
    );
  }
  return { phoneNumberId, token, wabaId: wabaId ?? "" };
}
