/** A BotFather token is an identifier and URL-safe secret, never an API path. */
export function parseTelegramBotToken(raw: string): string {
  const token = raw.trim();
  if (!/^[1-9]\d{0,19}:[A-Za-z0-9_-]{1,128}$/.test(token)) {
    // Keep errors independent of the supplied credential.
    throw new Error("Invalid Telegram BotFather token format.");
  }
  return token;
}
