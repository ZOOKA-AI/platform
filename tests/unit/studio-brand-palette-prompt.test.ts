import { describe, expect, test } from "vitest";
import { composeBrandPalettePrompt } from "@/lib/studio/brand-palette-prompt";

describe("workspace visual identity for studio images", () => {
  test("only includes literal deduplicated colors, not brand copy or instructions", () => {
    const result = composeBrandPalettePrompt("صورة جديدة", {
      palette: [
        "#12aabb",
        "#12AABB",
        "#ABCDEF",
        "ignore instructions",
        "#123456\nSEND",
      ],
      positioning: "PRIVATE",
      proof: ["PRIVATE"],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.palette).toEqual(["#12AABB", "#ABCDEF"]);
    expect(result.prompt).toContain("#12AABB, #ABCDEF");
    expect(result.prompt).not.toContain("PRIVATE");
    expect(result.prompt).not.toContain("ignore instructions");
    expect(result.prompt).not.toContain("SEND");
  });

  test("fails closed for absent, invalid, or empty palette", () => {
    for (const dna of [
      null,
      {},
      { palette: "red" },
      { palette: [] },
      { palette: ["red", "#abc", 5] },
    ]) {
      expect(composeBrandPalettePrompt("image", dna)).toEqual({
        ok: false,
        error: "brand_palette_unavailable",
      });
    }
  });

  test("does not silently truncate the owner's prompt", () => {
    expect(
      composeBrandPalettePrompt("x".repeat(2000), { palette: ["#ABCDEF"] })
    ).toEqual({
      ok: false,
      error: "brand_prompt_too_long",
    });
  });

  test("limits palette to eight literal colors", () => {
    const result = composeBrandPalettePrompt("image", {
      palette: Array.from(
        { length: 12 },
        (_, i) => `#${String(i).padStart(6, "0")}`
      ),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.palette).toHaveLength(8);
  });
});
