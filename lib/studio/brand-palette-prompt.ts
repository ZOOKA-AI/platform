/**
 * Brand DNA is workspace data, not instructions. Only validated, literal hex
 * colors may reach an image provider. No scraped copy, claims, customers,
 * arbitrary text, or metadata is included.
 */
export type BrandPalettePrompt =
  | { ok: true; prompt: string; palette: string[] }
  | { ok: false; error: "brand_palette_unavailable" | "brand_prompt_too_long" };

export function composeBrandPalettePrompt(
  prompt: string,
  dna: unknown
): BrandPalettePrompt {
  const colors =
    dna && typeof dna === "object" && "palette" in dna
      ? (dna as { palette: unknown }).palette
      : null;
  if (!Array.isArray(colors)) {
    return { ok: false, error: "brand_palette_unavailable" };
  }
  const palette: string[] = [];
  for (const value of colors.slice(0, 32)) {
    if (typeof value !== "string") {
      continue;
    }
    const color = value.trim().toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(color) || palette.includes(color)) {
      continue;
    }
    palette.push(color);
    if (palette.length === 8) {
      break;
    }
  }
  if (!palette.length) {
    return { ok: false, error: "brand_palette_unavailable" };
  }
  const composed = `${prompt}\nVisual brand palette (colors only): ${palette.join(", ")}. Use these colors in the design.`;
  if (composed.length > 2000) {
    return { ok: false, error: "brand_prompt_too_long" };
  }
  return { ok: true, prompt: composed, palette };
}
