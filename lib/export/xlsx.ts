import ExcelJS from "exceljs";
import type { ExportDocument } from "./types";

/**
 * Real .xlsx workbook. Arabic works in Excel without shaping tricks because the
 * sheet itself is marked right-to-left, so cells, headers and column order all
 * read correctly.
 */
export async function renderXlsx(doc: ExportDocument): Promise<Buffer> {
  const direction = doc.direction ?? "rtl";
  const rtl = direction === "rtl";
  const workbook = new ExcelJS.Workbook();
  workbook.creator = doc.author ?? "ZOOKA-AI";
  workbook.created = new Date();
  workbook.title = doc.title;

  const sheetName =
    doc.title
      .replace(/[\\/*?:[\]]/g, " ")
      .trim()
      .slice(0, 31) || "Sheet1";
  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ rightToLeft: rtl }],
  });

  sheet.addRow([doc.title]).font = { bold: true, size: 14 };
  sheet.addRow([]);

  let widest = 8;
  for (const block of doc.blocks) {
    if (block.type === "heading") {
      const row = sheet.addRow([block.text]);
      row.font = { bold: true, size: block.level === 1 ? 13 : 12 };
      widest = Math.max(widest, block.text.length);
      continue;
    }

    if (block.type === "paragraph") {
      sheet.addRow([block.text]).alignment = {
        wrapText: true,
        vertical: "top",
        horizontal: rtl ? "right" : "left",
      };
      widest = Math.max(widest, Math.min(block.text.length, 60));
      continue;
    }

    if (block.type === "bullets") {
      for (const item of block.items) {
        sheet.addRow([`• ${item}`]).alignment = {
          wrapText: true,
          vertical: "top",
          horizontal: rtl ? "right" : "left",
        };
        widest = Math.max(widest, Math.min(item.length + 2, 60));
      }
      continue;
    }

    const header = sheet.addRow(block.headers);
    header.font = { bold: true };
    header.eachCell((cell) => {
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFEDE9FE" },
      };
      cell.alignment = { horizontal: rtl ? "right" : "left" };
    });
    for (const row of block.rows) {
      const added = sheet.addRow(row);
      added.eachCell((cell) => {
        cell.alignment = {
          horizontal: rtl ? "right" : "left",
          vertical: "top",
          wrapText: true,
        };
      });
    }
    sheet.addRow([]);
    for (const headerCell of block.headers) {
      widest = Math.max(widest, Math.min(headerCell.length + 4, 60));
    }
  }

  sheet.getColumn(1).width = widest;

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}
