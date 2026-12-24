// Public links may prefill the form only. Never infer consent or a site ID.
export function registrationDefaults(
  params: Record<string, string | string[] | undefined>
): { domain: string; years: 1 | 2 | 10 } {
  const domain =
    typeof params.domain === "string" ? params.domain.toLowerCase() : "";
  if (
    !/^(?!xn--)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.com$/.test(domain) ||
    ![undefined, "1", "2", "10"].includes(params.years as string | undefined)
  ) {
    return { domain: "", years: 1 };
  }
  return {
    domain,
    years: params.years === "2" ? 2 : params.years === "10" ? 10 : 1,
  };
}
