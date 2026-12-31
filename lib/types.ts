import type { InferUITool, UIMessage } from "ai";
import { z } from "zod";
import type { ArtifactKind } from "@/components/artifact";
import type { RunReport } from "@/lib/ai/execution-status";
import type { createDocument } from "./ai/tools/create-document";
import type { createDocumentTools } from "./ai/tools/document-tools";
import type { createGenerateImage } from "./ai/tools/generate-image";
import type { getWeather } from "./ai/tools/get-weather";
import type { createGoogleDriveTools } from "./ai/tools/google-drive";
import type { requestSuggestions } from "./ai/tools/request-suggestions";
import type { updateDocument } from "./ai/tools/update-document";
import type { createWebSearch } from "./ai/tools/web-search";
import type { Suggestion } from "./db/schema";

export interface DataPart {
  type: "append-message";
  message: string;
}

export const messageMetadataSchema = z.object({
  createdAt: z.string(),
});

export type MessageMetadata = z.infer<typeof messageMetadataSchema>;

type weatherTool = InferUITool<typeof getWeather>;
type createDocumentTool = InferUITool<ReturnType<typeof createDocument>>;
type updateDocumentTool = InferUITool<ReturnType<typeof updateDocument>>;
type readDocumentTool = InferUITool<
  ReturnType<typeof createDocumentTools>["readDocument"]
>;
// The UI stream keeps only a receipt. Preserve each success/error variant.
type DocumentReceipt<T> = T extends unknown ? Omit<T, "content"> : never;
type requestSuggestionsTool = InferUITool<
  ReturnType<typeof requestSuggestions>
>;
type webSearchTool = InferUITool<ReturnType<typeof createWebSearch>>;
type generateImageTool = InferUITool<ReturnType<typeof createGenerateImage>>;
type googleDriveSearchTool = InferUITool<
  ReturnType<typeof createGoogleDriveTools>["searchGoogleDrive"]
>;
type googleDriveReadTool = InferUITool<
  ReturnType<typeof createGoogleDriveTools>["readGoogleDriveFile"]
>;

interface ChatToolMap {
  getWeather: weatherTool;
  createDocument: createDocumentTool;
  updateDocument: updateDocumentTool;
  readDocument: {
    input: readDocumentTool["input"];
    output: DocumentReceipt<readDocumentTool["output"]>;
  };
  requestSuggestions: requestSuggestionsTool;
  searchWeb: webSearchTool;
  generateImage: generateImageTool;
  searchGoogleDrive: googleDriveSearchTool;
  readGoogleDriveFile: googleDriveReadTool;
}

interface CustomUIDataMap {
  textDelta: string;
  imageDelta: string;
  sheetDelta: string;
  codeDelta: string;
  suggestion: Suggestion;
  appendMessage: string;
  id: string;
  title: string;
  kind: ArtifactKind;
  clear: null;
  finish: null;
  "document-error": string;
  "chat-title": string;
  "redacted-messages": Array<{ id: string; parts: unknown[] }>;
  "chat-approval": {
    messageId: string;
    toolCallId: string;
    approvalId: string;
    approved: boolean;
  };
  "run-report": RunReport;
  /** Transient: the server stopped a long run at its limit and the client may continue it once. */
  continuation: NonNullable<RunReport["continuation"]>;
}

// Preserve the closed structural types required by the AI SDK Record constraints.
export type ChatTools = { [K in keyof ChatToolMap]: ChatToolMap[K] };
export type CustomUIDataTypes = {
  [K in keyof CustomUIDataMap]: CustomUIDataMap[K];
};

export type ChatMessage = UIMessage<
  MessageMetadata,
  CustomUIDataTypes,
  ChatTools
>;

export interface Attachment {
  name: string;
  url: string;
  contentType: string;
}
