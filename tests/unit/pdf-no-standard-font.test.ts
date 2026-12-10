import PDFDocument from "pdfkit";
import { afterEach, expect, test, vi } from "vitest";
import { renderPdf } from "@/lib/export/pdf";

afterEach(() => vi.restoreAllMocks());

const STANDARD_FONTS =
  /^(Courier|Helvetica|Times|Symbol|ZapfDingbats)(-(Bold|Oblique|BoldOblique|Italic|BoldItalic|Roman))?$/;

// Bundled into a server function, pdfkit has no data/ directory, so a standard font
// (Helvetica is the constructor default) cannot load and every PDF export failed. The export
// must start on the embedded font and never select a standard one.
test("the PDF export never selects a pdfkit standard font", async () => {
  const proto = PDFDocument.prototype as unknown as {
    initFonts: (font?: unknown) => void;
    font: (src: unknown) => unknown;
  };
  const initFonts = vi.spyOn(proto, "initFonts");
  const font = vi.spyOn(proto, "font");
  const pdf = await renderPdf({
    title: "تقرير ZOOKA-AI",
    blocks: [
      { type: "heading", text: "ملخص" },
      { type: "paragraph", text: "نص عربي مع English text و 2026." },
    ],
  });
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  const requested = [
    ...initFonts.mock.calls.map(([source]) => source ?? "Helvetica"),
    ...font.mock.calls.map(([source]) => source),
  ].filter((source): source is string => typeof source === "string");
  expect(requested.filter((source) => STANDARD_FONTS.test(source))).toEqual([]);
});
