import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import type { ExportDocument } from "./types";

const FONT = "Amiri";

function alignment(direction: "rtl" | "ltr") {
  return direction === "rtl" ? AlignmentType.RIGHT : AlignmentType.LEFT;
}

function headingLevel(level: 1 | 2 | 3 | undefined) {
  if (level === 3) {
    return HeadingLevel.HEADING_3;
  }
  if (level === 2) {
    return HeadingLevel.HEADING_2;
  }
  return HeadingLevel.HEADING_1;
}

/**
 * Real .docx (Office Open XML) with Arabic support: the paragraph is marked
 * bidirectional and every run is marked right-to-left, so Word and LibreOffice
 * shape the letters themselves and the file stays editable.
 */
export async function renderDocx(doc: ExportDocument): Promise<Buffer> {
  const direction = doc.direction ?? "rtl";
  const rtl = direction === "rtl";
  const children: Array<Paragraph | Table> = [];

  children.push(
    new Paragraph({
      bidirectional: rtl,
      alignment: alignment(direction),
      heading: HeadingLevel.TITLE,
      children: [
        new TextRun({ text: doc.title, rightToLeft: rtl, bold: true }),
      ],
    })
  );

  for (const block of doc.blocks) {
    if (block.type === "heading") {
      children.push(
        new Paragraph({
          bidirectional: rtl,
          alignment: alignment(direction),
          heading: headingLevel(block.level),
          children: [
            new TextRun({ text: block.text, rightToLeft: rtl, bold: true }),
          ],
        })
      );
      continue;
    }

    if (block.type === "paragraph") {
      children.push(
        new Paragraph({
          bidirectional: rtl,
          alignment: alignment(direction),
          children: [new TextRun({ text: block.text, rightToLeft: rtl })],
        })
      );
      continue;
    }

    if (block.type === "bullets") {
      for (const item of block.items) {
        children.push(
          new Paragraph({
            bidirectional: rtl,
            alignment: alignment(direction),
            bullet: { level: 0 },
            children: [new TextRun({ text: item, rightToLeft: rtl })],
          })
        );
      }
      continue;
    }

    const headerRow = new TableRow({
      tableHeader: true,
      children: block.headers.map(
        (header) =>
          new TableCell({
            children: [
              new Paragraph({
                bidirectional: rtl,
                alignment: alignment(direction),
                children: [
                  new TextRun({ text: header, rightToLeft: rtl, bold: true }),
                ],
              }),
            ],
          })
      ),
    });

    const bodyRows = block.rows.map(
      (row) =>
        new TableRow({
          children: row.map(
            (cell) =>
              new TableCell({
                children: [
                  new Paragraph({
                    bidirectional: rtl,
                    alignment: alignment(direction),
                    children: [new TextRun({ text: cell, rightToLeft: rtl })],
                  }),
                ],
              })
          ),
        })
    );

    children.push(
      new Table({
        visuallyRightToLeft: rtl,
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [headerRow, ...bodyRows],
      })
    );
  }

  const document = new Document({
    creator: doc.author ?? "ZOOKA-AI",
    title: doc.title,
    subject: doc.subject,
    styles: {
      default: {
        document: {
          run: { font: FONT, size: 24 },
        },
      },
    },
    sections: [
      {
        properties: {
          page: { margin: { top: 720, right: 720, bottom: 720, left: 720 } },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(document);
}
