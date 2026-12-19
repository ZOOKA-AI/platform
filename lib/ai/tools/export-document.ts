import { put } from "@vercel/blob";
import { tool } from "ai";
import { z } from "zod";
import { requestOrigin } from "@/lib/app-origin";
import { absoluteFileUrl, blobPathToUrl } from "@/lib/blob-path";
import {
  countWorkspaceUsageSince,
  trackWorkspaceUsage,
} from "@/lib/db/queries";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import { renderExport } from "@/lib/export";
import { EXPORT_LIMITS } from "@/lib/export/types";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";

/** Files one workspace may create in a rolling day. A safety cap, not a sales limit. */
export const EXPORT_DAILY_CAP = 50;
const EXPORT_USAGE_EVENT = "export_document";

/**
 * Turns a finished piece of work into a real Word, PDF or Excel file.
 *
 * The renderer already exists in `lib/export`; this tool only decides what goes
 * into it, stores the bytes in the workspace's private blob prefix and hands back
 * the authenticated `/api/files/...` URL, so a file is never readable by another
 * tenant. It never reports success without bytes on disk.
 */

const cellSchema = z.string().max(EXPORT_LIMITS.maxTextLength);

const blockSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("heading"),
    text: z.string().min(1).max(EXPORT_LIMITS.maxTextLength),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  }),
  z.object({
    type: z.literal("paragraph"),
    text: z.string().min(1).max(EXPORT_LIMITS.maxTextLength),
  }),
  z.object({
    type: z.literal("bullets"),
    items: z
      .array(z.string().min(1).max(EXPORT_LIMITS.maxTextLength))
      .min(1)
      .max(200),
  }),
  z.object({
    type: z.literal("table"),
    headers: z.array(cellSchema).min(1).max(EXPORT_LIMITS.maxTableColumns),
    rows: z.array(z.array(cellSchema)).min(1).max(EXPORT_LIMITS.maxTableRows),
  }),
]);

export const exportDocumentInput = z.object({
  title: z.string().min(1).max(200),
  format: z.enum(["docx", "pdf", "xlsx"]),
  direction: z.enum(["rtl", "ltr"]).optional(),
  blocks: z.array(blockSchema).min(1).max(EXPORT_LIMITS.maxBlocks),
});

export type ExportDocumentInput = z.infer<typeof exportDocumentInput>;

/** The first lines of the document, so the conversation can preview it. */
export function previewOf(input: ExportDocumentInput) {
  const text = input.blocks
    .map((block) =>
      block.type === "table"
        ? `${block.headers.join(" | ")}\n${block.rows.length} rows`
        : block.type === "bullets"
          ? block.items.map((item) => `- ${item}`).join("\n")
          : block.text
    )
    .join("\n\n");
  return text.length > 600 ? `${text.slice(0, 600)}…` : text;
}

export const createExportDocument = ({
  organizationId,
  userId,
  authorizedAgentRun = false,
}: {
  organizationId: string;
  userId: string;
  authorizedAgentRun?: boolean;
}) =>
  tool({
    description:
      "Create a real downloadable file (Word .docx, PDF or Excel .xlsx) from finished work and give the user a link to it. Use when the user asks for a document, report, contract, plan, invoice or spreadsheet as a file, or asks to export something already written. Provide the full content yourself in blocks: heading, paragraph, bullets, table. Write the text in the user's language (Arabic is fully supported, right-to-left by default) and never describe a file as created unless this tool returns a url.",
    inputSchema: exportDocumentInput,
    execute: async ({ title, format, direction, blocks }) => {
      const context = { organizationId, userId };
      // Server-side gates, in the order a refusal should be reported: capability
      // first, then the safety cap, then the work itself.
      // The agent route already checked access and reserved this run. Its
      // reservation can consume the final slot before the exporter runs.
      const phase = <T>(work: () => Promise<T>) =>
        runInTenantPhase(context, work);
      if (
        !authorizedAgentRun &&
        !(await getWorkspaceEntitlements(organizationId, phase)).canUseAgentMode
      ) {
        return {
          error: "upgrade_required",
          message:
            "File creation needs a plan with agent mode. Tell the user plainly and do not claim a file was created.",
        };
      }
      const refusal = await phase(async () => {
        const usedToday = await countWorkspaceUsageSince({
          organizationId,
          event: EXPORT_USAGE_EVENT,
          since: new Date(Date.now() - 24 * 60 * 60 * 1000),
        });
        if (usedToday >= EXPORT_DAILY_CAP) {
          return {
            error: "quota_exhausted",
            usedToday,
            dailyCap: EXPORT_DAILY_CAP,
            message: `This workspace has reached ${EXPORT_DAILY_CAP} files in 24 hours. Tell the user when it resets; do not claim a file was created.`,
          };
        }
        return null;
      });
      if (refusal) {
        return refusal;
      }

      // Finish admission before rendering or Blob storage, so neither keeps a
      // database transaction open.
      const rendered = await renderExport(format, {
        title,
        direction: direction ?? "rtl",
        blocks,
      });

      try {
        const stored = await put(
          `${organizationId}/exports/${Date.now()}-${rendered.filename}`,
          rendered.buffer,
          {
            access: "private",
            contentType: rendered.contentType,
            addRandomSuffix: true,
          }
        );

        // Only after the bytes exist: a failed write must not consume quota.
        await runInTenantPhase(context, () =>
          trackWorkspaceUsage({
            organizationId,
            userId,
            event: EXPORT_USAGE_EVENT,
            quantity: 1,
          })
        );

        // The model quotes this link back to the person, so it must be absolute: a bare
        // path let production invent `https://platform.zoka.ai/api/files/...`.
        const path = blobPathToUrl(stored.pathname);
        return {
          url: absoluteFileUrl(path, await requestOrigin()),
          path,
          filename: rendered.filename,
          format,
          bytes: rendered.buffer.byteLength,
          preview: previewOf({ title, format, direction, blocks }),
          note: "The file is ready. Give the user this exact link and one short sentence; do not paste the file contents again, and never rewrite or shorten the link.",
        };
      } catch {
        return {
          error: "storage",
          message:
            "The file could not be stored on this deployment, so no download link exists. Tell the user honestly and do not claim a file was created.",
        };
      }
    },
  });
