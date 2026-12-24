import ExcelJS from "exceljs";
import { describe, expect, test } from "vitest";
import { renderDocx, renderExport, renderPdf, renderXlsx } from "@/lib/export";
import {
  hasArabic,
  isShapedArabic,
  shapeArabic,
  toPdfVisualText,
} from "@/lib/export/arabic";
import type { ExportDocument } from "@/lib/export/types";
import { assertExportDocument, exportFilename } from "@/lib/export/types";

const arabicDoc: ExportDocument = {
  title: "تقرير زوكا الشهري",
  direction: "rtl",
  blocks: [
    { type: "heading", text: "الملخص التنفيذي", level: 1 },
    {
      type: "paragraph",
      text: "ارتفع عدد المحادثات بنسبة 24% خلال نوفمبر 2026.",
    },
    { type: "bullets", items: ["العملاء الجدد: 128", "التكاملات المتصلة: 14"] },
    {
      type: "table",
      headers: ["الخدمة", "العدد", "الإيراد"],
      rows: [
        ["تنظيف الفلل", "42", "12,600"],
        ["مكافحة الحشرات", "17", "4,250"],
      ],
    },
  ],
};

const englishDoc: ExportDocument = {
  title: "Monthly report",
  direction: "ltr",
  blocks: [
    { type: "heading", text: "Summary", level: 2 },
    { type: "paragraph", text: "Conversations grew 24% in November 2026." },
    {
      type: "table",
      headers: ["Service", "Count"],
      rows: [["Villa cleaning", "42"]],
    },
  ],
};

describe("arabic text pipeline", () => {
  test("detects Arabic and leaves Latin untouched", () => {
    expect(hasArabic("تقرير")).toBe(true);
    expect(hasArabic("report 2026")).toBe(false);
    expect(shapeArabic("report 2026")).toBe("report 2026");
  });

  test("shapes Arabic into presentation forms", () => {
    const shaped = shapeArabic("مرحبا بالعالم");
    expect(isShapedArabic(shaped)).toBe(true);
    expect(shaped.length).toBeGreaterThan(0);
  });

  test("keeps digits in order while reordering Arabic for the page", () => {
    const visual = toPdfVisualText("مرحبا 2026", "rtl");
    expect(visual).toContain("2026");
    expect(isShapedArabic(visual)).toBe(true);
    expect(visual.indexOf("2026")).toBeLessThan(visual.length);
  });

  test("ltr documents are not reordered", () => {
    expect(toPdfVisualText("Hello 2026", "ltr")).toBe("Hello 2026");
  });
});

describe("document limits", () => {
  test("rejects a table row whose width differs from the header", () => {
    expect(() =>
      assertExportDocument({
        title: "x",
        blocks: [{ type: "table", headers: ["a", "b"], rows: [["only-one"]] }],
      })
    ).toThrow("export_row_width_mismatch");
  });

  test("rejects a document without a title", () => {
    expect(() => assertExportDocument({ title: "  ", blocks: [] })).toThrow(
      "export_title_required"
    );
  });

  test("builds a readable filename for an Arabic title", () => {
    expect(exportFilename("تقرير زوكا / نوفمبر", "pdf")).toBe(
      "تقرير-زوكا-نوفمبر.pdf"
    );
    expect(exportFilename("", "docx")).toBe("document.docx");
  });
});

describe("docx output", () => {
  test("is a real zip package and is non-trivial", async () => {
    const buffer = await renderDocx(arabicDoc);
    expect(buffer.subarray(0, 2).toString("binary")).toBe("PK");
    expect(buffer.byteLength).toBeGreaterThan(4000);
  });

  test("carries the Arabic text inside the package", async () => {
    const buffer = await renderDocx(arabicDoc);
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(buffer);
    const xml = await zip.file("word/document.xml")?.async("string");
    expect(xml).toBeTruthy();
    expect(xml).toContain("الملخص التنفيذي");
    expect(xml).toContain("تنظيف الفلل");
    expect(xml).toContain("w:rtl");
  });
});

describe("xlsx output", () => {
  test("is a readable workbook with right-to-left sheets and real cells", async () => {
    const buffer = await renderXlsx(arabicDoc);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    expect(sheet).toBeTruthy();
    expect(sheet.views?.[0]?.rightToLeft).toBe(true);

    const values = sheet
      .getSheetValues()
      .flat()
      .filter((value): value is string => typeof value === "string");
    expect(values).toContain("تقرير زوكا الشهري");
    expect(values).toContain("تنظيف الفلل");
    expect(values).toContain("12,600");
  });

  test("honours left-to-right documents", async () => {
    const buffer = await renderXlsx(englishDoc);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(workbook.worksheets[0].views?.[0]?.rightToLeft).toBe(false);
  });
});

describe("pdf output", () => {
  test("is a real PDF with the Arabic font embedded", async () => {
    const buffer = await renderPdf(arabicDoc);
    expect(buffer.subarray(0, 5).toString("binary")).toBe("%PDF-");
    expect(buffer.byteLength).toBeGreaterThan(5000);
    const asText = buffer.toString("latin1");
    expect(asText).toContain("Amiri");
    expect(asText).toContain("%%EOF");
  });

  test("embeds the font file so no viewer needs a local Arabic font", async () => {
    const buffer = await renderPdf(englishDoc);
    const asText = buffer.toString("latin1");
    expect(asText).toContain("FontFile2");
  });
});

describe("renderExport entry point", () => {
  test.each([
    [
      "docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
    [
      "xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ],
    ["pdf", "application/pdf"],
  ] as const)(
    "returns %s with the right content type",
    async (format, contentType) => {
      const rendered = await renderExport(format, arabicDoc);
      expect(rendered.contentType).toBe(contentType);
      expect(rendered.filename.endsWith(`.${format}`)).toBe(true);
      expect(rendered.buffer.byteLength).toBeGreaterThan(1000);
    }
  );
});
