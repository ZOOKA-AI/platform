import { tool, type UIMessageStreamWriter } from "ai";
import type { Session } from "next-auth";
import { z } from "zod";
import {
  createDocumentFailureReporter,
  withDocumentFailureStage,
} from "@/lib/artifacts/document-diagnostics";
import {
  awaitDocumentOperation,
  documentAttemptCache,
  documentSignal,
} from "@/lib/artifacts/document-lifecycle";
import { operationalRequestWithoutDocument } from "@/lib/artifacts/request-intent";
import { documentHandlersByArtifactKind } from "@/lib/artifacts/server";
import { getDocumentById } from "@/lib/db/queries";
import { runAfterResponseInTenant } from "@/lib/db/tenant-client";
import type { ChatMessage } from "@/lib/types";

interface UpdateDocumentProps {
  session: Session;
  requestSignal?: AbortSignal;
  requestText?: string;
  dataStream: UIMessageStreamWriter<ChatMessage>;
}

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
        if (!session?.user?.id || !session.user.organizationId) {
          throw new Error("document_session_required");
        }
        const reportFailure = createDocumentFailureReporter(
          "update",
          "unknown",
          signal
        );
        // This lookup also runs after the streaming request's transaction closes.
        // Complete its short scope before starting document generation.
        let document: Awaited<ReturnType<typeof getDocumentById>>;
        try {
          document = await withDocumentFailureStage(
            "lookup",
            () => {
              signal.throwIfAborted();
              return awaitDocumentOperation(
                runAfterResponseInTenant(
                  {
                    organizationId: session.user.organizationId,
                    userId: session.user.id,
                  },
                  async () => {
                    signal.throwIfAborted();
                    return getDocumentById({
                      id,
                      organizationId: session.user.organizationId,
                    });
                  }
                ),
                signal
              );
            },
            reportFailure
          );
        } catch {
          // Lookup failures precede the artifact stream. Keep connection/provider
          // details out of the execution ledger's thrown-error path as well.
          return {
            error: signal.aborted
              ? "document_cancelled_or_timed_out"
              : "document_generation_or_save_failed",
            state: "NOT_VERIFIED" as const,
          };
        }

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
