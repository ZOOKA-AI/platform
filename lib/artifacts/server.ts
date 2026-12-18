import type { UIMessageStreamWriter } from "ai";
import type { Session } from "next-auth";
import { codeDocumentHandler } from "@/artifacts/code/server";
import { sheetDocumentHandler } from "@/artifacts/sheet/server";
import { textDocumentHandler } from "@/artifacts/text/server";
import type { ArtifactKind } from "@/components/artifact";
import { getDocumentById, saveDocument } from "../db/queries";
import type { Document } from "../db/schema";
import { runAfterResponseInTenant } from "../db/tenant-client";
import type { ChatMessage } from "../types";
import {
  createDocumentFailureReporter,
  withDocumentFailureStage,
} from "./document-diagnostics";
import {
  awaitDocumentOperation,
  persistVerifiedDocument,
} from "./document-lifecycle";
import type { DocumentEvidence } from "./source-evidence";

export interface SaveDocumentProps {
  id: string;
  title: string;
  kind: ArtifactKind;
  content: string;
  userId: string;
}

export interface CreateDocumentCallbackProps {
  id: string;
  title: string;
  requestText?: string;
  dataStream: UIMessageStreamWriter<ChatMessage>;
  session: Session;
  evidence?: DocumentEvidence;
  abortSignal?: AbortSignal;
}

export interface UpdateDocumentCallbackProps {
  document: Document;
  description: string;
  dataStream: UIMessageStreamWriter<ChatMessage>;
  session: Session;
  evidence?: DocumentEvidence;
  abortSignal?: AbortSignal;
}

export interface DocumentHandler<T = ArtifactKind> {
  kind: T;
  onCreateDocument: (args: CreateDocumentCallbackProps) => Promise<void>;
  onUpdateDocument: (args: UpdateDocumentCallbackProps) => Promise<void>;
}

export function createDocumentHandler<T extends ArtifactKind>(config: {
  kind: T;
  onCreateDocument: (params: CreateDocumentCallbackProps) => Promise<string>;
  onUpdateDocument: (params: UpdateDocumentCallbackProps) => Promise<string>;
}): DocumentHandler<T> {
  return {
    kind: config.kind,
    onCreateDocument: async (args: CreateDocumentCallbackProps) => {
      if (!args.session?.user?.id || !args.session.user.organizationId) {
        throw new Error("document_session_required");
      }

      const signal = args.abortSignal ?? new AbortController().signal;
      const reportFailure = createDocumentFailureReporter(
        "create",
        config.kind,
        signal
      );
      const draftContent = await withDocumentFailureStage(
        "generation",
        () =>
          config.onCreateDocument({
            id: args.id,
            title: args.title,
            requestText: args.requestText,
            dataStream: args.dataStream,
            session: args.session,
            evidence: args.evidence,
            abortSignal: args.abortSignal,
          }),
        reportFailure
      );

      // Generation can outlive the streaming request's transaction. Reopen only
      // the save/readback work in the authenticated workspace's own scope.
      await withDocumentFailureStage(
        "persistence_transaction",
        () => {
          signal.throwIfAborted();
          return awaitDocumentOperation(
            runAfterResponseInTenant(
              {
                organizationId: args.session.user.organizationId,
                userId: args.session.user.id,
              },
              () =>
                persistVerifiedDocument({
                  content: draftContent,
                  onFailure: reportFailure,
                  signal,
                  save: () =>
                    saveDocument({
                      id: args.id,
                      title: args.title,
                      content: draftContent,
                      kind: config.kind,
                      userId: args.session.user.id,
                      organizationId: args.session.user.organizationId,
                    }),
                  read: () =>
                    getDocumentById({
                      id: args.id,
                      organizationId: args.session.user.organizationId,
                    }),
                })
            ),
            signal
          );
        },
        reportFailure
      );

      return;
    },
    onUpdateDocument: async (args: UpdateDocumentCallbackProps) => {
      if (!args.session?.user?.id || !args.session.user.organizationId) {
        throw new Error("document_session_required");
      }

      const signal = args.abortSignal ?? new AbortController().signal;
      const reportFailure = createDocumentFailureReporter(
        "update",
        config.kind,
        signal
      );
      const draftContent = await withDocumentFailureStage(
        "generation",
        () =>
          config.onUpdateDocument({
            document: args.document,
            description: args.description,
            dataStream: args.dataStream,
            session: args.session,
            evidence: args.evidence,
            abortSignal: args.abortSignal,
          }),
        reportFailure
      );

      // Generation can outlive the streaming request's transaction. Reopen only
      // the save/readback work in the authenticated workspace's own scope.
      await withDocumentFailureStage(
        "persistence_transaction",
        () => {
          signal.throwIfAborted();
          return awaitDocumentOperation(
            runAfterResponseInTenant(
              {
                organizationId: args.session.user.organizationId,
                userId: args.session.user.id,
              },
              () =>
                persistVerifiedDocument({
                  content: draftContent,
                  onFailure: reportFailure,
                  signal,
                  save: () =>
                    saveDocument({
                      id: args.document.id,
                      title: args.document.title,
                      content: draftContent,
                      kind: config.kind,
                      userId: args.session.user.id,
                      organizationId: args.session.user.organizationId,
                    }),
                  read: () =>
                    getDocumentById({
                      id: args.document.id,
                      organizationId: args.session.user.organizationId,
                    }),
                })
            ),
            signal
          );
        },
        reportFailure
      );

      return;
    },
  };
}

/*
 * Use this array to define the document handlers for each artifact kind.
 */
export const documentHandlersByArtifactKind: DocumentHandler[] = [
  textDocumentHandler,
  codeDocumentHandler,
  sheetDocumentHandler,
];

export const artifactKinds = ["text", "code", "sheet"] as const;
