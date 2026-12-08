/** Only a local chat destination can carry a pending connector request. */
export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== "string" || !value) {
    return null;
  }
  if (!/^\/chat\/[A-Za-z0-9-]{1,64}$/.test(value) && value !== "/") {
    return null;
  }
  return value;
}

export function connectorSettingsHref(
  providerId: string,
  returnTo?: string | null
) {
  const back = safeReturnPath(returnTo);
  const query = `advanced=${encodeURIComponent(providerId)}${back ? `&returnTo=${encodeURIComponent(back)}` : ""}`;
  return `/settings/integrations?${query}#connector-settings`;
}
