import { operationalRequestWithoutDocument } from "@/lib/artifacts/request-intent";
import {
  documentAttemptCache,
  documentSignal,
} from "@/lib/artifacts/document-lifecycle";
import { tool, type UIMessageStreamWriter } from "ai";
import type { Session } from "next-auth";
import { z } from "zod";
import { documentHandlersByArtifactKind } from "@/lib/artifacts/server";
import { getDocumentById } from "@/lib/db/queries";
import type { ChatMessage } from "@/lib/types";

type UpdateDocumentProps = {
  session: Session;
  requestSignal?: AbortSignal;
  requestText?: string;
  dataStream: UIMessageStreamWriter<ChatMessage>;
};

export const updateDocument = ({
  session,
  dataStream,
  requestSignal,
  requestText,
}: UpdateDocumentProps) => {
  const once = documentAttemptCache();
  return tool({
    description: "Update a document with the given description.",
    inputSchema: z.object({
      id: z.string().describe("The ID of the document to update"),
      description: z
        .string()
        .describe("The description of changes that need to be made"),
    }),
    execute: async ({ id, description }, { abortSignal, toolCallId }) =>
      once(toolCallId, async () => {
        if (requestText && operationalRequestWithoutDocument(requestText)) {
          return {
            state: "BLOCKED" as const,
            error: "document_not_requested",
            content:
              "NOT_EXECUTED — طلب إصلاح أو فحص لا يُستبدل بمستند / Operational work was not executed by creating a document.",
          };
        }
        const signal = documentSignal(
          requestSignal && abortSignal
            ? AbortSignal.any([requestSignal, abortSignal])
            : (requestSignal ?? abortSignal)
        );
        const document = await getDocumentById({
          id,
          organizationId: session.user.organizationId,
        });

        if (!document) {
          return {
            error: "Document not found",
          };
        }

        dataStream.write({
          type: "data-kind",
          data: document.kind,
          transient: true,
        });
        dataStream.write({ type: "data-id", data: id, transient: true });
        dataStream.write({
          type: "data-title",
          data: document.title,
          transient: true,
        });
        dataStream.write({
          type: "data-clear",
          data: null,
          transient: true,
        });

        const documentHandler = documentHandlersByArtifactKind.find(
          (documentHandlerByArtifactKind) =>
            documentHandlerByArtifactKind.kind === document.kind
        );

        if (!documentHandler) {
          throw new Error(
            `No document handler found for kind: ${document.kind}`
          );
        }

        try {
          await documentHandler.onUpdateDocument({
            document,
            description,
            dataStream,
            session,
            abortSignal: signal,
          });

          return {
            id,
            title: document.title,
            kind: document.kind,
            content: "Document content was saved and read back.",
            persisted: true,
          };
        } catch {
          const error = signal.aborted
            ? "document_cancelled_or_timed_out"
            : "document_generation_or_save_failed";
          dataStream.write({
            type: "data-document-error",
            data: error,
            transient: true,
          });
          return { error, state: "NOT_VERIFIED" as const };
        } finally {
          dataStream.write({
            type: "data-finish",
            data: null,
            transient: true,
          });
        }
      }),
  });
};
