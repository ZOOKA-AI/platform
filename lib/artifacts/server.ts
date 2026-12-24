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
  type DocumentFailureReporter,
  withDocumentFailureStage,
} from "./document-diagnostics";
import {
  awaitDocumentOperation,
  persistVerifiedDocument,
} from "./document-lifecycle";
import { documentReadbackMatches } from "./document-save";
import type { DocumentEvidence } from "./source-evidence";

export interface SaveDocumentProps {
  id: string;
  title: string;
  kind: ArtifactKind;
  content: string;
  userId: string;
}

export interface CreateDocumentCallbackProps {
  evidence?: DocumentEvidence;
  id: string;
  title: string;
  requestText?: string;
  dataStream: UIMessageStreamWriter<ChatMessage>;
  session: Session;
  abortSignal?: AbortSignal;
}

export interface UpdateDocumentCallbackProps {
  evidence?: DocumentEvidence;
  document: Document;
  description: string;
  dataStream: UIMessageStreamWriter<ChatMessage>;
  session: Session;
  abortSignal?: AbortSignal;
}

export interface DocumentHandler<T = ArtifactKind> {
  kind: T;
  onCreateDocument: (args: CreateDocumentCallbackProps) => Promise<void>;
  onUpdateDocument: (args: UpdateDocumentCallbackProps) => Promise<void>;
}

// Generation can outlive the request transaction. Keep the insert and the
// independent latest-version query in one fresh, authenticated transaction.
async function saveGeneratedDocument(
  draft: Parameters<typeof saveDocument>[0],
  signal: AbortSignal,
  reportFailure: DocumentFailureReporter,
  previous?: Document
) {
  const { id, organizationId, userId } = draft;
  const matchesDraft = (row: Document | undefined) =>
    documentReadbackMatches(row, draft) &&
    row.userId === userId &&
    row.organizationId === organizationId;

  await withDocumentFailureStage(
    "persistence_transaction",
    () => {
      signal.throwIfAborted();
      return awaitDocumentOperation(
        runAfterResponseInTenant({ organizationId, userId }, () =>
          persistVerifiedDocument({
            content: draft.content,
            previousContent: previous?.content,
            onFailure: reportFailure,
            signal,
            save: () => saveDocument(draft),
            read: () => getDocumentById({ id, organizationId }),
            // Document's primary key is (id, createdAt). Equal text alone
            // cannot distinguish this write from another saved revision.
            matchesRevision: (stored, rows) =>
              rows?.length === 1 &&
              matchesDraft(rows[0]) &&
              matchesDraft(stored) &&
              rows[0].createdAt.getTime() === stored.createdAt.getTime() &&
              (!previous || stored.createdAt > previous.createdAt),
          })
        ),
        signal
      );
    },
    reportFailure
  );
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
            evidence: args.evidence,
            id: args.id,
            title: args.title,
            requestText: args.requestText,
            dataStream: args.dataStream,
            session: args.session,
            abortSignal: args.abortSignal,
          }),
        reportFailure
      );

      await saveGeneratedDocument(
        {
          id: args.id,
          title: args.title,
          content: draftContent,
          kind: config.kind,
          userId: args.session.user.id,
          organizationId: args.session.user.organizationId,
        },
        signal,
        reportFailure
      );
    },
    onUpdateDocument: async (args: UpdateDocumentCallbackProps) => {
      if (!args.session?.user?.id || !args.session.user.organizationId) {
        throw new Error("document_session_required");
      }
      if (
        args.document.userId !== args.session.user.id ||
        args.document.organizationId !== args.session.user.organizationId ||
        args.document.kind !== config.kind
      ) {
        throw new Error("document_not_found");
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
            evidence: args.evidence,
            document: args.document,
            description: args.description,
            dataStream: args.dataStream,
            session: args.session,
            abortSignal: args.abortSignal,
          }),
        reportFailure
      );

      await saveGeneratedDocument(
        {
          id: args.document.id,
          title: args.document.title,
          content: draftContent,
          kind: config.kind,
          userId: args.session.user.id,
          organizationId: args.session.user.organizationId,
        },
        signal,
        reportFailure,
        args.document
      );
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
