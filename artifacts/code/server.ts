import { streamObject } from "ai";
import { z } from "zod";
import { codePrompt, updateDocumentPrompt } from "@/lib/ai/prompts";
import { getArtifactModel } from "@/lib/ai/providers";
import { createDocumentHandler } from "@/lib/artifacts/server";

export const codeDocumentHandler = createDocumentHandler<"code">({
  kind: "code",
  onCreateDocument: async ({ title, requestText, dataStream, abortSignal }) => {
    let draftContent = "";

    const { fullStream } = streamObject({
      model: getArtifactModel(),
      abortSignal,
      maxRetries: 0,
      maxOutputTokens: 4096,
      system: codePrompt,
      prompt: requestText?.trim()
        ? `Document title: ${title}\n\nUser request:\n${requestText}`
        : title,
      schema: z.object({
        code: z.string(),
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
        const { code } = object;

        if (code) {
          dataStream.write({
            type: "data-codeDelta",
            data: code ?? "",
            transient: true,
          });

          draftContent = code;
        }
      }
    }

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
      system: updateDocumentPrompt(document.content, "code"),
      prompt: description,
      schema: z.object({
        code: z.string(),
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
        const { code } = object;

        if (code) {
          dataStream.write({
            type: "data-codeDelta",
            data: code ?? "",
            transient: true,
          });

          draftContent = code;
        }
      }
    }

    return draftContent;
  },
});
