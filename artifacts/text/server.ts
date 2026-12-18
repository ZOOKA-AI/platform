import { smoothStream, streamText } from "ai";
import {
  textDocumentWriterPrompt,
  updateDocumentPrompt,
} from "@/lib/ai/prompts";
import { getArtifactModel } from "@/lib/ai/providers";
import { createDocumentHandler } from "@/lib/artifacts/server";

export const textDocumentHandler = createDocumentHandler<"text">({
  kind: "text",
  onCreateDocument: async ({ title, requestText, dataStream, abortSignal }) => {
    let draftContent = "";

    const { fullStream } = streamText({
      model: getArtifactModel(),
      abortSignal,
      // fullStream throws into the redacted failure reporter below. Avoid SDK raw stderr.
      onError: () => undefined,
      maxRetries: 0,
      maxOutputTokens: 4096,
      system: textDocumentWriterPrompt,
      experimental_transform: smoothStream({ chunking: "word" }),
      prompt: requestText?.trim()
        ? `Document title: ${title}\n\nUser request:\n${requestText}`
        : title,
    });

    for await (const delta of fullStream) {
      if (delta.type === "error") {
        throw delta.error;
      }
      abortSignal?.throwIfAborted();
      const { type } = delta;

      if (type === "text-delta") {
        const { text } = delta;

        draftContent += text;

        dataStream.write({
          type: "data-textDelta",
          data: text,
          transient: true,
        });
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

    const { fullStream } = streamText({
      model: getArtifactModel(),
      abortSignal,
      // fullStream throws into the redacted failure reporter below. Avoid SDK raw stderr.
      onError: () => undefined,
      maxRetries: 0,
      maxOutputTokens: 4096,
      system: updateDocumentPrompt(document.content, "text"),
      experimental_transform: smoothStream({ chunking: "word" }),
      prompt: description,
      providerOptions: {
        openai: {
          prediction: {
            type: "content",
            content: document.content,
          },
        },
      },
    });

    for await (const delta of fullStream) {
      if (delta.type === "error") {
        throw delta.error;
      }
      abortSignal?.throwIfAborted();
      const { type } = delta;

      if (type === "text-delta") {
        const { text } = delta;

        draftContent += text;

        dataStream.write({
          type: "data-textDelta",
          data: text,
          transient: true,
        });
      }
    }

    return draftContent;
  },
});
