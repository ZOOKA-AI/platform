import { renderDocx } from "./docx";
import { renderPdf } from "./pdf";
import type { ExportDocument, ExportFormat, RenderedExport } from "./types";
import {
  assertExportDocument,
  exportContentType,
  exportFilename,
} from "./types";
import { renderXlsx } from "./xlsx";

export { renderDocx } from "./docx";
export { renderPdf } from "./pdf";
export * from "./types";
export { renderXlsx } from "./xlsx";

/** Single entry point used by the API route and by tests. */
export async function renderExport(
  format: ExportFormat,
  doc: ExportDocument
): Promise<RenderedExport> {
  assertExportDocument(doc);

  const buffer =
    format === "docx"
      ? await renderDocx(doc)
      : format === "xlsx"
        ? await renderXlsx(doc)
        : await renderPdf(doc);

  return {
    buffer,
    contentType: exportContentType(format),
    extension: format,
    filename: exportFilename(doc.title, format),
  };
}
