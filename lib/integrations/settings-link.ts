export function connectorSettingsHref(providerId: string) {
  return `/settings/integrations?advanced=${encodeURIComponent(providerId)}#connector-settings`;
}
