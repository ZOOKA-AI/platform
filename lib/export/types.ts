export const exportFormats = ["docx", "pdf", "xlsx"] as const;

export type ExportFormat = (typeof exportFormats)[number];

export type ExportBlock =
  | { type: "heading"; text: string; level?: 1 | 2 | 3 }
  | { type: "paragraph"; text: string }
  | { type: "bullets"; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] };

export interface ExportDocument {
  title: string;
  blocks: ExportBlock[];
  /** Text direction. Defaults to rtl, because Arabic is the primary audience. */
  direction?: "rtl" | "ltr";
  author?: string;
  subject?: string;
}

export interface RenderedExport {
  buffer: Buffer;
  contentType: string;
  extension: ExportFormat;
  filename: string;
}

export const EXPORT_LIMITS = {
  maxBlocks: 2000,
  maxTextLength: 20_000,
  maxTableRows: 5000,
  maxTableColumns: 40,
} as const;

export function isExportFormat(value: unknown): value is ExportFormat {
  return (
    typeof value === "string" &&
    (exportFormats as readonly string[]).includes(value)
  );
}

export function exportContentType(format: ExportFormat): string {
  switch (format) {
    case "docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "xlsx":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "pdf":
      return "application/pdf";
    default:
      throw new Error("Unsupported export format");
  }
}

/**
 * Builds a safe download filename: keeps letters and digits from any script,
 * collapses everything else to single dashes.
 */
export function exportFilename(title: string, format: ExportFormat): string {
  const base = (title || "document")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${base || "document"}.${format}`;
}

/** Throws when the document is outside the accepted size envelope. */
export function assertExportDocument(input: ExportDocument): void {
  if (!input || typeof input !== "object") {
    throw new Error("export_document_required");
  }
  if (typeof input.title !== "string" || input.title.trim().length === 0) {
    throw new Error("export_title_required");
  }
  if (!Array.isArray(input.blocks)) {
    throw new Error("export_blocks_required");
  }
  if (input.blocks.length > EXPORT_LIMITS.maxBlocks) {
    throw new Error("export_too_many_blocks");
  }
  for (const block of input.blocks) {
    if (!block || typeof block !== "object") {
      throw new Error("export_block_invalid");
    }
    if (block.type === "table") {
      if (block.headers.length > EXPORT_LIMITS.maxTableColumns) {
        throw new Error("export_too_many_columns");
      }
      if (block.rows.length > EXPORT_LIMITS.maxTableRows) {
        throw new Error("export_too_many_rows");
      }
      for (const row of block.rows) {
        if (row.length !== block.headers.length) {
          throw new Error("export_row_width_mismatch");
        }
      }
      continue;
    }
    const text = block.type === "bullets" ? block.items.join(" ") : block.text;
    if (typeof text !== "string") {
      throw new Error("export_block_invalid");
    }
    if (text.length > EXPORT_LIMITS.maxTextLength) {
      throw new Error("export_text_too_long");
    }
  }
}
