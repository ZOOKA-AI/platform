import {
  type DocumentDraft,
  documentReadbackMatches,
  readDocumentVersions,
  saveDocumentRevision,
} from "@/lib/artifacts/document-save";
import {
  type CodeOrigin,
  codeExcerpt,
  type prepareCodeImport,
} from "@/lib/chat/code-import";
import { codeRevisionTitle } from "@/lib/chat/code-revision";
import { codeScopeHeaders, type ImportScope } from "@/lib/chat/code-scope";
import { MAX_CHAT_TEXT_LENGTH } from "@/lib/chat-input-limit";

export type CodeSource = ReturnType<typeof prepareCodeImport>;
export function messageWithCode(
  prompt: string,
  source: CodeSource,
  index: number
) {
  const text = [prompt, codeExcerpt(source, index)]
    .filter(Boolean)
    .join("\n\n");
  return text.length <= MAX_CHAT_TEXT_LENGTH ? text : null;
}

// Keep the original file in the author's text library. No executable artifact
// or shared project is created. After an uncertain write only re-read that id.
export async function confirmCodeDocument(
  scope: ImportScope,
  id: string,
  source: CodeSource,
  checkOnly: boolean,
  request: typeof fetch = fetch,
  origin: CodeOrigin = "file",
  previousDigest?: string
) {
  const draft: DocumentDraft = {
    id,
    kind: "text",
    title: await codeRevisionTitle(source.name, source.content, origin),
    content: source.content,
  };
  const scopedRequest: typeof fetch = (url, init) => {
    const headers = new Headers(init?.headers);
    for (const [name, value] of Object.entries(codeScopeHeaders(scope))) {
      headers.set(name, value);
    }
    if (previousDigest && init?.method === "POST") {
      headers.set("x-zooka-code-base", previousDigest);
    }
    return request(url, { ...init, headers });
  };
  const saved = checkOnly
    ? (await readDocumentVersions(id, scopedRequest)).at(-1)
    : (await saveDocumentRevision(draft, scopedRequest)).document;
  if (
    !documentReadbackMatches(saved, draft) ||
    saved.userId !== scope.userId ||
    saved.organizationId !== scope.organizationId
  ) {
    throw new Error("document_save_not_verified");
  }
  return saved.id;
}
