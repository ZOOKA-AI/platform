import { streamObject } from "ai";
import { z } from "zod";
import { sheetPrompt, updateDocumentPrompt } from "@/lib/ai/prompts";
import { getArtifactModel } from "@/lib/ai/providers";
import { createDocumentHandler } from "@/lib/artifacts/server";

export const sheetDocumentHandler = createDocumentHandler<"sheet">({
  kind: "sheet",
  onCreateDocument: async ({ title, requestText, dataStream, abortSignal }) => {
    let draftContent = "";

    const { fullStream } = streamObject({
      model: getArtifactModel(),
      abortSignal,
      maxRetries: 0,
      maxOutputTokens: 4096,
      system: sheetPrompt,
      prompt: requestText?.trim()
        ? `Document title: ${title}\n\nUser request:\n${requestText}`
        : title,
      schema: z.object({
        csv: z.string().describe("CSV data"),
      }),
    });

    for await (const delta of fullStream) {
      if (delta.type === "error") {
        throw delta.error;
      }
      abortSignal?.throwIfAborted();
      const { type } = delta;

      if (type === "object") {
        const { object } = delta;
        const { csv } = object;

        if (csv) {
          dataStream.write({
            type: "data-sheetDelta",
            data: csv,
            transient: true,
          });

          draftContent = csv;
        }
      }
    }

    dataStream.write({
      type: "data-sheetDelta",
      data: draftContent,
      transient: true,
    });

    return draftContent;
  },
  onUpdateDocument: async ({
    document,
    description,
    dataStream,
    abortSignal,
  }) => {
    let draftContent = "";

    const { fullStream } = streamObject({
      model: getArtifactModel(),
      abortSignal,
      maxRetries: 0,
      maxOutputTokens: 4096,
      system: updateDocumentPrompt(document.content, "sheet"),
      prompt: description,
      schema: z.object({
        csv: z.string(),
      }),
    });

    for await (const delta of fullStream) {
      if (delta.type === "error") {
        throw delta.error;
      }
      abortSignal?.throwIfAborted();
      const { type } = delta;

      if (type === "object") {
        const { object } = delta;
        const { csv } = object;

        if (csv) {
          dataStream.write({
            type: "data-sheetDelta",
            data: csv,
            transient: true,
          });

          draftContent = csv;
        }
      }
    }

    return draftContent;
  },
});
