import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { hasArabic, rtlLineRuns, shapeArabic, toPdfVisualText } from "./arabic";
import type { ExportDocument } from "./types";

const FONT_NAME = "Amiri";
let cachedFont: Buffer | null = null;

/** Reads the bundled Arabic font once per process. */
export function arabicFontPath(): string {
  return path.join(process.cwd(), "assets", "fonts", "Amiri-Regular.ttf");
}

export function loadArabicFont(): Buffer {
  if (cachedFont) {
    return cachedFont;
  }
  cachedFont = fs.readFileSync(arabicFontPath());
  return cachedFont;
}

/**
 * Draws a pure-Arabic line so the glyphs land right-to-left but the text stream
 * stays in logical order. PDF has no bidi engine: the old path wrote the
 * visual-order string, which looked right and extracted reversed. Here each
 * shaped cluster is placed explicitly, right to left, while the stream keeps the
 * reading order, so copy, search and pdftotext return the original words.
 * Returns the y after the last line.
 */
function drawRtlLogical(
  pdf: PDFKit.PDFDocument,
  text: string,
  options: { x: number; width: number; y: number; size: number }
) {
  const { x, width, size } = options;
  const rightEdge = x + width;
  const lineHeight = size * 1.6;
  const spaceWidth = pdf.widthOfString(" ");
  let lineY = options.y;
  let cursor = rightEdge;

  for (const run of rtlLineRuns(text)) {
    // An Arabic run is shaped and drawn cluster by cluster, right to left, while the stream keeps
    // the reading order. A Latin or numeric run is drawn in one call so it is not reversed, and its
    // own spaces survive, which is what makes `pdftotext` keep the words apart.
    // The trailing space travels with the run so the stream itself carries the separator; a gap
    // alone loses the word break exactly where the direction changes (`AIتخدم`).
    const pieces = run.rtl ? Array.from(shapeArabic(run.text)) : [run.text];
    const widths = pieces.map((piece) => pdf.widthOfString(piece));
    const wordWidth = widths.reduce((total, w) => total + w, 0);

    if (cursor - wordWidth < x && cursor !== rightEdge) {
      lineY += lineHeight;
      cursor = rightEdge;
    }

    // Arabic-Indic digits (٣٢١) read left to right, but the font's layout engine treats them as
    // Arabic script and mirrors the number when drawn in one call. Place them one by one, left to
    // right, starting at the left edge of the run.
    if (!run.rtl && /[\u0660-\u0669\u06F0-\u06F9]/.test(run.text)) {
      let left = cursor - wordWidth;
      for (const digit of Array.from(run.text)) {
        pdf.text(digit, left, lineY, { lineBreak: false });
        left += pdf.widthOfString(digit);
      }
      cursor -= wordWidth + (run.glue ? 0 : spaceWidth * 1.25);
      continue;
    }

    let consumed = 0;
    for (let index = 0; index < pieces.length; index += 1) {
      consumed += widths[index];
      // Piece 0 is the first character read, so it sits furthest right.
      pdf.text(pieces[index], cursor - consumed, lineY, { lineBreak: false });
    }
    // The gap alone is not enough: an extractor rebuilds words from positions, and a run drawn
    // right to left makes the next one jump back to the right, so `ZOOKA AIتخدم` came back joined.
    // A real space in the stream, drawn in the gap, keeps the words apart for any reader.
    // A run glued to the next piece of the same word ("و" before "DOCX") gets no gap.
    cursor -= wordWidth + (run.glue ? 0 : spaceWidth * 1.25);
  }

  return lineY + lineHeight;
}

function collect(stream: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
    stream.end();
  });
}

/**
 * Real PDF. PDF has no shaping or bidi engine, so Arabic is converted to
 * presentation forms and reordered before drawing, and the Amiri font is
 * embedded so the file renders the same everywhere.
 */
export async function renderPdf(doc: ExportDocument): Promise<Buffer> {
  const direction = doc.direction ?? "rtl";
  const rtl = direction === "rtl";

  const pdf = new PDFDocument({
    // Without this, the constructor loads the standard Helvetica font from pdfkit's own data
    // directory. Once pdfkit is bundled into a server function that directory does not exist, and
    // every PDF export failed with "Cannot load the standard font Helvetica" (preview, 2 Dec 2026).
    // Starting on the embedded Amiri font means no standard font is ever read.
    font: arabicFontPath(),
    size: "A4",
    margins: { top: 56, bottom: 56, left: 56, right: 56 },
    info: {
      Title: doc.title,
      Author: doc.author ?? "ZOOKA-AI",
      Subject: doc.subject ?? "",
      Creator: "ZOOKA-AI export engine",
    },
  });

  pdf.registerFont(FONT_NAME, loadArabicFont());
  pdf.font(FONT_NAME);

  const width = pdf.page.width - pdf.page.margins.left - pdf.page.margins.right;
  const align = rtl ? "right" : "left";
  const x = pdf.page.margins.left;

  const writeLine = (
    text: string,
    size: number,
    options: { gapAfter?: number; boldish?: boolean } = {}
  ) => {
    pdf.fontSize(size);
    if (options.boldish) {
      pdf.fillColor("#111111");
    } else {
      pdf.fillColor("#1f2937");
    }

    // Any line carrying Arabic is placed run by run: the Arabic words stay in logical order in
    // the stream and the Latin or numeric words keep their own order, so extraction returns the
    // sentence as written instead of the mirrored visual string.
    if (rtl && hasArabic(text)) {
      const nextY = drawRtlLogical(pdf, text, { x, width, y: pdf.y, size });
      pdf.y = nextY;
      if (options.gapAfter) {
        pdf.moveDown(options.gapAfter);
      }
      return;
    }

    const visual = toPdfVisualText(text, direction);
    pdf.text(visual, x, pdf.y, { width, align, lineGap: 2 });
    if (options.gapAfter) {
      pdf.moveDown(options.gapAfter);
    }
  };

  writeLine(doc.title, 20, { gapAfter: 0.8 });
  pdf.moveTo(x, pdf.y);
  pdf.strokeColor("#c4b5fd").lineWidth(1).moveDown(0.4);

  for (const block of doc.blocks) {
    if (pdf.y > pdf.page.height - pdf.page.margins.bottom - 40) {
      pdf.addPage();
    }

    if (block.type === "heading") {
      writeLine(block.text, block.level === 1 ? 16 : 13, { gapAfter: 0.4 });
      continue;
    }

    if (block.type === "paragraph") {
      writeLine(block.text, 11, { gapAfter: 0.5 });
      continue;
    }

    if (block.type === "bullets") {
      for (const item of block.items) {
        writeLine(`• ${item}`, 11);
      }
      pdf.moveDown(0.5);
      continue;
    }

    // A real grid: equal columns, the first column on the right in a right-to-left document,
    // each cell placed with the same run logic as a line so mixed text keeps its order.
    const columns = Math.max(1, block.headers.length);
    const cellWidth = width / columns;
    const pad = 6;
    const drawRow = (cells: string[], size: number, header: boolean) => {
      if (pdf.y > pdf.page.height - pdf.page.margins.bottom - 40) {
        pdf.addPage();
      }
      const top = pdf.y;
      pdf.fontSize(size).fillColor(header ? "#111111" : "#1f2937");
      let bottom = top;
      cells.slice(0, columns).forEach((cell, index) => {
        const column = rtl ? columns - 1 - index : index;
        const cellX = x + column * cellWidth + pad;
        const innerWidth = cellWidth - pad * 2;
        let end: number;
        if (rtl && hasArabic(cell)) {
          end = drawRtlLogical(pdf, cell, {
            x: cellX,
            width: innerWidth,
            y: top + pad,
            size,
          });
        } else {
          pdf.text(toPdfVisualText(cell, direction), cellX, top + pad, {
            width: innerWidth,
            align,
          });
          end = pdf.y;
        }
        bottom = Math.max(bottom, end);
      });
      const height = bottom - top + pad;
      if (header) {
        pdf
          .save()
          .fillOpacity(0.12)
          .rect(x, top, width, height)
          .fill("#7c3aed")
          .restore();
        // Redraw the header text over the fill.
        pdf.fillColor("#111111");
        cells.slice(0, columns).forEach((cell, index) => {
          const column = rtl ? columns - 1 - index : index;
          const cellX = x + column * cellWidth + pad;
          if (rtl && hasArabic(cell)) {
            drawRtlLogical(pdf, cell, {
              x: cellX,
              width: cellWidth - pad * 2,
              y: top + pad,
              size,
            });
          } else {
            pdf.text(toPdfVisualText(cell, direction), cellX, top + pad, {
              width: cellWidth - pad * 2,
              align,
            });
          }
        });
      }
      pdf
        .lineWidth(0.6)
        .strokeColor("#d1d5db")
        .rect(x, top, width, height)
        .stroke();
      for (let column = 1; column < columns; column += 1) {
        pdf
          .moveTo(x + column * cellWidth, top)
          .lineTo(x + column * cellWidth, top + height)
          .stroke();
      }
      pdf.y = top + height;
    };
    drawRow(block.headers, 11, true);
    for (const row of block.rows) {
      drawRow(row, 10, false);
    }
    pdf.y += 10;
  }

  return collect(pdf);
}
