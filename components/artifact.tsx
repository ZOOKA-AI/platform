import type { UseChatHelpers } from "@ai-sdk/react";
import { formatDistance } from "date-fns";
import equal from "fast-deep-equal";
import { AnimatePresence, motion } from "framer-motion";
import {
  type Dispatch,
  memo,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import useSWR, { useSWRConfig } from "swr";
import { useWindowSize } from "usehooks-ts";
import { codeArtifact } from "@/artifacts/code/client";
import { imageArtifact } from "@/artifacts/image/client";
import { sheetArtifact } from "@/artifacts/sheet/client";
import { textArtifact } from "@/artifacts/text/client";
import { useArtifact } from "@/hooks/use-artifact";
import {
  createDocumentEditSession,
  DOCUMENT_TITLE_LIMIT,
  documentDownload,
  documentRevisionHasContentHistory,
  draftFromDocument,
  readDocumentVersions,
  sameDocumentDraft,
} from "@/lib/artifacts/document-save";
import type { Document, Vote } from "@/lib/db/schema";
import type { Attachment, ChatMessage } from "@/lib/types";
import { ArtifactActions } from "./artifact-actions";
import { ArtifactCloseButton } from "./artifact-close-button";
import { ArtifactMessages } from "./artifact-messages";
import { MultimodalInput } from "./multimodal-input";
import { Toolbar } from "./toolbar";
import { useSidebar } from "./ui/sidebar";
import { VersionFooter } from "./version-footer";
import type { VisibilityType } from "./visibility-selector";

export const artifactDefinitions = [
  textArtifact,
  codeArtifact,
  imageArtifact,
  sheetArtifact,
];
export type ArtifactKind = (typeof artifactDefinitions)[number]["kind"];

export interface UIArtifact {
  title: string;
  documentId: string;
  kind: ArtifactKind;
  content: string;
  isVisible: boolean;
  error?: string;
  status: "streaming" | "idle";
  boundingBox: {
    top: number;
    left: number;
    width: number;
    height: number;
  };
}

function PureArtifact({
  addToolApprovalResponse,
  chatId,
  lang = "ar",
  input,
  setInput,
  status,
  stop,
  attachments,
  setAttachments,
  sendMessage,
  messages,
  setMessages,
  regenerate,
  votes,
  isReadonly,
  selectedVisibilityType,
  selectedModelId,
  agentMode,
  onAgentModeChange,
  onRetry,
}: {
  addToolApprovalResponse: UseChatHelpers<ChatMessage>["addToolApprovalResponse"];
  chatId: string;
  lang?: "ar" | "en";
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  status: UseChatHelpers<ChatMessage>["status"];
  stop: UseChatHelpers<ChatMessage>["stop"];
  attachments: Attachment[];
  setAttachments: Dispatch<SetStateAction<Attachment[]>>;
  messages: ChatMessage[];
  setMessages: UseChatHelpers<ChatMessage>["setMessages"];
  votes: Vote[] | undefined;
  sendMessage: UseChatHelpers<ChatMessage>["sendMessage"];
  regenerate: UseChatHelpers<ChatMessage>["regenerate"];
  isReadonly: boolean;
  selectedVisibilityType: VisibilityType;
  selectedModelId: string;
  agentMode: boolean;
  onAgentModeChange: (enabled: boolean) => void;
  onRetry: () => void;
}) {
  const { artifact, setArtifact, metadata, setMetadata } = useArtifact();

  const {
    data: documents,
    isLoading: isDocumentsFetching,
    error: documentReadError,
    mutate: mutateDocuments,
  } = useSWR<Document[]>(
    artifact.documentId !== "init" && artifact.status !== "streaming"
      ? `/api/document?id=${artifact.documentId}`
      : null,
    () => readDocumentVersions(artifact.documentId),
    { errorRetryCount: 1 }
  );

  const [mode, setMode] = useState<"edit" | "diff">("edit");
  const [currentVersionIndex, setCurrentVersionIndex] = useState(-1);
  const { open: isSidebarOpen } = useSidebar();
  const { mutate } = useSWRConfig();
  // Switching artifacts replaces the editor child, but must not discard this
  // document's draft or an unresolved save. Keep sessions for this panel's life.
  const editSessions = useRef(
    new Map<string, ReturnType<typeof createDocumentEditSession>>()
  );
  const editSession = useMemo(() => {
    const id = artifact.documentId;
    let session = editSessions.current.get(id);
    if (!session) {
      session = createDocumentEditSession({
        id,
        onVerified: ({ versions }) => {
          mutate(`/api/document?id=${id}`, versions, {
            revalidate: false,
          }).catch(() => undefined);
        },
      });
      editSessions.current.set(id, session);
    }
    return session;
  }, [artifact.documentId, mutate]);
  const editState = useSyncExternalStore(
    editSession.subscribe,
    editSession.getSnapshot,
    editSession.getSnapshot
  );
  const latestDocument = documents?.at(-1);
  const document =
    latestDocument?.id === artifact.documentId ? latestDocument : null;

  useEffect(() => {
    if (
      artifact.status !== "streaming" &&
      documents &&
      documents.length > 0 &&
      documents.at(-1)?.id === artifact.documentId
    ) {
      const mostRecentDocument = documents.at(-1);

      if (mostRecentDocument) {
        setCurrentVersionIndex(documents.length - 1);
        editSession.hydrate(mostRecentDocument);
      }
    }
  }, [documents, artifact.documentId, artifact.status, editSession]);

  useEffect(() => {
    if (!editState.draft || artifact.status === "streaming") {
      return;
    }
    const draft = editState.draft;
    setArtifact((current) => {
      if (current.documentId !== draft.id || current.status === "streaming") {
        return current;
      }
      // Editing may intentionally clear a saved body. Generation failures belong
      // to the stream; syncing a manual draft must neither invent nor erase one.
      if (current.title === draft.title && current.content === draft.content) {
        return current;
      }
      return { ...current, title: draft.title, content: draft.content };
    });
  }, [editState.draft, artifact.status, setArtifact]);

  // A switch cancels only the timer. Reopening retains the draft and offers
  // explicit save/readback controls; it never retries an ambiguous write.
  useEffect(() => editSession.cancelScheduledSave, [editSession]);

  const saveContent = useCallback(
    (updatedContent: string, debounce: boolean) => {
      if (
        isReadonly ||
        artifact.status === "streaming" ||
        !document ||
        currentVersionIndex !== (documents?.length ?? 0) - 1
      ) {
        return;
      }
      editSession.edit({ content: updatedContent });
      editSession.scheduleSave(debounce ? 2000 : 0);
    },
    [
      document,
      documents?.length,
      currentVersionIndex,
      artifact.status,
      isReadonly,
      editSession,
    ]
  );

  function getDocumentContentById(index: number) {
    if (!documents) {
      return "";
    }
    if (!documents[index]) {
      return "";
    }
    return documents[index].content ?? "";
  }

  const handleVersionChange = (type: "next" | "prev" | "toggle" | "latest") => {
    if (!documents) {
      return;
    }

    if (type === "latest") {
      setCurrentVersionIndex(documents.length - 1);
      setMode("edit");
    }

    if (type === "toggle") {
      setMode((currentMode) => (currentMode === "edit" ? "diff" : "edit"));
    }

    if (type === "prev") {
      if (currentVersionIndex > 0) {
        setCurrentVersionIndex((index) => index - 1);
      }
    } else if (type === "next" && currentVersionIndex < documents.length - 1) {
      setCurrentVersionIndex((index) => index + 1);
    }
  };

  const [isToolbarVisible, setIsToolbarVisible] = useState(false);

  /*
   * NOTE: if there are no documents, or if
   * the documents are being fetched, then
   * we mark it as the current version.
   */

  const isCurrentVersion =
    artifact.status !== "streaming" && documents && documents.length > 0
      ? currentVersionIndex === documents.length - 1
      : true;

  const streamedDraft = {
    id: artifact.documentId,
    title: artifact.title,
    content: artifact.content,
    kind: artifact.kind,
  };
  const activeDraft =
    artifact.status === "streaming"
      ? streamedDraft
      : (editState.draft ?? streamedDraft);
  const visibleDraft =
    !isCurrentVersion && documents?.[currentVersionIndex]
      ? draftFromDocument(documents[currentVersionIndex])
      : activeDraft;
  const isSaving =
    editState.status === "saving" || editState.status === "checking";
  const isContentDirty = Boolean(
    editState.draft &&
      (!editState.saved ||
        !sameDocumentDraft(editState.draft, draftFromDocument(editState.saved)))
  );
  const saveUnconfirmed = editState.status === "unconfirmed";
  const visibleSavedDocument = isCurrentVersion
    ? editState.saved
    : documents?.[currentVersionIndex];
  const savedRevisionUnverified = Boolean(
    visibleSavedDocument &&
      !documentRevisionHasContentHistory(visibleSavedDocument, documents ?? [])
  );
  const downloadVerified =
    artifact.status !== "streaming" &&
    !artifact.error &&
    !documentReadError &&
    !savedRevisionUnverified &&
    (isCurrentVersion
      ? Boolean(
          editState.saved && !isContentDirty && editState.status === "idle"
        )
      : true);
  const canEdit =
    !isReadonly &&
    artifact.status !== "streaming" &&
    isCurrentVersion &&
    Boolean(editState.saved);

  const { width: windowWidth, height: windowHeight } = useWindowSize();
  // On small screens the user-opened editor is a bottom panel; chat remains reachable.
  const isMobile = !windowWidth || windowWidth < 1024;

  const artifactDefinition = artifactDefinitions.find(
    (definition) => definition.kind === artifact.kind
  );

  if (!artifactDefinition) {
    throw new Error("Artifact definition not found!");
  }

  useEffect(() => {
    if (artifact.documentId !== "init" && artifactDefinition.initialize) {
      artifactDefinition.initialize({
        documentId: artifact.documentId,
        setMetadata,
      });
    }
  }, [artifact.documentId, artifactDefinition, setMetadata]);

  return (
    <AnimatePresence>
      {!artifact.isVisible && artifact.documentId !== "init" && (
        <section
          aria-label="حالة المستند / Document progress"
          className="bg-background mx-auto mb-2 w-full max-w-4xl shrink-0 rounded-lg border px-3 py-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 text-sm break-words" role="status">
              {activeDraft.title} —{" "}
              {artifact.status === "streaming"
                ? "جارٍ الكتابة / Writing"
                : artifact.error ||
                    documentReadError ||
                    saveUnconfirmed ||
                    savedRevisionUnverified
                  ? "تعذّر تأكيد الحفظ / Save not confirmed"
                  : isSaving
                    ? "جارٍ حفظ التغييرات / Saving changes"
                    : isContentDirty
                      ? "تغييرات غير محفوظة / Unsaved changes"
                      : downloadVerified
                        ? "تم الحفظ / Saved"
                        : "جارٍ التحقق من الحفظ / Checking save"}
            </span>
            <button
              className="rounded border px-2 py-1 text-sm"
              onClick={() =>
                setArtifact((current) => ({ ...current, isVisible: true }))
              }
              type="button"
            >
              فتح المستند / Open document
            </button>
          </div>
          {artifact.status === "streaming" &&
            artifact.kind === "text" &&
            artifact.content.trim() && (
              <pre
                className="mt-2 max-h-24 overflow-auto text-sm break-words whitespace-pre-wrap"
                dir="auto"
              >
                {artifact.content.slice(-1200)}
              </pre>
            )}
        </section>
      )}
      {artifact.isVisible && (
        <motion.div
          animate={{ opacity: 1 }}
          className={
            isMobile
              ? "mx-auto mb-2 flex w-full max-w-4xl shrink-0"
              : "pointer-events-none fixed inset-0 z-50 flex h-dvh w-dvw bg-transparent"
          }
          data-testid="artifact"
          exit={{ opacity: 0, transition: { delay: 0.4 } }}
          initial={{ opacity: 1 }}
        >
          {!isMobile && (
            <motion.div
              animate={{ width: windowWidth, right: 0 }}
              className="bg-background fixed h-dvh"
              exit={{
                width: isSidebarOpen ? windowWidth - 256 : windowWidth,
                right: 0,
              }}
              initial={{
                width: isSidebarOpen ? windowWidth - 256 : windowWidth,
                right: 0,
              }}
            />
          )}

          {!isMobile && (
            <motion.div
              animate={{
                opacity: 1,
                x: 0,
                scale: 1,
                transition: {
                  delay: 0.1,
                  type: "spring",
                  stiffness: 300,
                  damping: 30,
                },
              }}
              className="bg-muted dark:bg-background relative h-dvh w-[400px] shrink-0"
              exit={{
                opacity: 0,
                x: 0,
                scale: 1,
                transition: { duration: 0 },
              }}
              initial={{ opacity: 0, x: 10, scale: 1 }}
            >
              <AnimatePresence>
                {!isCurrentVersion && (
                  <motion.div
                    animate={{ opacity: 1 }}
                    className="absolute top-0 left-0 z-50 h-dvh w-[400px] bg-zinc-900/50"
                    exit={{ opacity: 0 }}
                    initial={{ opacity: 0 }}
                  />
                )}
              </AnimatePresence>

              <div className="flex h-full flex-col items-center justify-between">
                <ArtifactMessages
                  addToolApprovalResponse={addToolApprovalResponse}
                  artifactStatus={artifact.status}
                  chatId={chatId}
                  isReadonly={isReadonly}
                  lang={lang}
                  messages={messages}
                  regenerate={regenerate}
                  setMessages={setMessages}
                  status={status}
                  votes={votes}
                />

                <div className="relative flex w-full flex-row items-end gap-2 px-4 pb-4">
                  <MultimodalInput
                    agentMode={agentMode}
                    attachments={attachments}
                    chatId={chatId}
                    className="bg-background dark:bg-muted"
                    input={input}
                    messages={messages}
                    onAgentModeChange={onAgentModeChange}
                    onRetry={onRetry}
                    selectedModelId={selectedModelId}
                    selectedVisibilityType={selectedVisibilityType}
                    sendMessage={sendMessage}
                    setAttachments={setAttachments}
                    setInput={setInput}
                    setMessages={setMessages}
                    status={status}
                    stop={stop}
                  />
                </div>
              </div>
            </motion.div>
          )}

          <motion.div
            animate={
              isMobile
                ? { opacity: 1 }
                : {
                    opacity: 1,
                    x: 400,
                    y: 0,
                    height: windowHeight,
                    width: windowWidth
                      ? windowWidth - 400
                      : "calc(100dvw-400px)",
                    borderRadius: 0,
                    transition: {
                      delay: 0,
                      type: "spring",
                      stiffness: 300,
                      damping: 30,
                      duration: 0.8,
                    },
                  }
            }
            className={
              isMobile
                ? "bg-background flex h-[32dvh] w-full flex-col overflow-y-auto rounded-lg border"
                : "bg-background dark:bg-muted pointer-events-auto fixed top-0 left-0 flex h-dvh flex-col overflow-y-auto border-zinc-200 md:border-l dark:border-zinc-700"
            }
            exit={{
              opacity: 0,
              scale: 0.5,
              transition: {
                delay: 0.1,
                type: "spring",
                stiffness: 600,
                damping: 30,
              },
            }}
            initial={
              isMobile
                ? { opacity: 1 }
                : {
                    opacity: 1,
                    x: artifact.boundingBox.left,
                    y: artifact.boundingBox.top,
                    height: artifact.boundingBox.height,
                    width: artifact.boundingBox.width,
                    borderRadius: 50,
                  }
            }
          >
            <div className="flex flex-wrap items-start justify-between gap-2 p-2">
              <div className="flex min-w-0 flex-1 flex-wrap items-start gap-3">
                <ArtifactCloseButton />
                <button
                  disabled={
                    !visibleDraft.content.trim() ||
                    artifact.status === "streaming"
                  }
                  onClick={() => {
                    const link = window.document.createElement("a");
                    const download = documentDownload(
                      visibleDraft,
                      downloadVerified
                    );
                    const url = URL.createObjectURL(download.blob);
                    link.href = url;
                    link.download = download.filename;
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                  type="button"
                >
                  {downloadVerified
                    ? "تنزيل / Download"
                    : "تنزيل المسودة المحلية / Download local draft"}
                </button>
                {artifact.status === "streaming" && (
                  <button
                    onClick={() => {
                      stop();
                      setArtifact((current) => ({
                        ...current,
                        status: "idle",
                        error: "document_cancelled_not_verified",
                      }));
                    }}
                    type="button"
                  >
                    إلغاء / Cancel
                  </button>
                )}

                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <label className="flex flex-col gap-1 text-sm">
                    <span>عنوان المستند / Document title</span>
                    <input
                      aria-label="عنوان المستند / Document title"
                      className="bg-background min-w-0 rounded border px-2 py-1 font-medium disabled:border-transparent"
                      dir="auto"
                      disabled={!canEdit}
                      maxLength={DOCUMENT_TITLE_LIMIT}
                      onChange={(event) => {
                        editSession.edit({ title: event.target.value });
                        editSession.scheduleSave();
                      }}
                      value={visibleDraft.title}
                    />
                  </label>

                  {saveUnconfirmed ? (
                    <div className="text-muted-foreground text-sm" role="alert">
                      تعذّر تأكيد الحفظ؛ المسودة ما زالت هنا. / Save not
                      confirmed; your draft is preserved.
                    </div>
                  ) : editState.status === "invalid" ? (
                    <div className="text-destructive text-sm" role="alert">
                      أدخل عنوانًا للمستند. / Enter a document title.
                    </div>
                  ) : isSaving || isContentDirty ? (
                    <div
                      className="text-muted-foreground text-sm"
                      role="status"
                    >
                      {editState.status === "checking"
                        ? "جارٍ التحقق من النسخة المحفوظة / Checking saved copy"
                        : editState.status === "saving"
                          ? "جارٍ حفظ التغييرات / Saving changes"
                          : "تغييرات غير محفوظة / Unsaved changes"}
                    </div>
                  ) : document && downloadVerified ? (
                    <div
                      className="text-muted-foreground text-sm"
                      role="status"
                    >
                      {`تم الحفظ / Saved — ${formatDistance(
                        new Date(document.createdAt),
                        new Date(),
                        {
                          addSuffix: true,
                        }
                      )}`}
                    </div>
                  ) : (
                    <div
                      className="text-muted-foreground text-sm"
                      role="status"
                    >
                      {artifact.status === "streaming"
                        ? "جارٍ الإنشاء / Generating"
                        : "NOT_VERIFIED"}
                    </div>
                  )}
                  {canEdit && (isContentDirty || saveUnconfirmed) && (
                    <div className="flex flex-wrap gap-2 text-sm">
                      <button
                        className="rounded border px-2 py-1"
                        disabled={isSaving}
                        onClick={() => {
                          editSession.verify();
                        }}
                        type="button"
                      >
                        التحقق من النسخة المحفوظة / Check saved copy
                      </button>
                      <button
                        className="rounded border px-2 py-1"
                        disabled={isSaving || !activeDraft.title.trim()}
                        onClick={() => {
                          editSession.save();
                        }}
                        type="button"
                      >
                        {saveUnconfirmed
                          ? "إعادة محاولة الحفظ / Retry save"
                          : "حفظ التغييرات / Save changes"}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <ArtifactActions
                artifact={artifact}
                currentVersionIndex={currentVersionIndex}
                handleVersionChange={handleVersionChange}
                isCurrentVersion={isCurrentVersion}
                metadata={metadata}
                mode={mode}
                setMetadata={setMetadata}
              />
            </div>

            {(artifact.error ||
              documentReadError ||
              savedRevisionUnverified) && (
              <div className="text-destructive p-3 text-sm" role="alert">
                NOT_VERIFIED — تعذر تأكيد حفظ المستند. المحتوى الجزئي ليس مستندًا
                مكتملًا.
                <button onClick={() => mutateDocuments()} type="button">
                  إعادة قراءة المحفوظ / Read saved copy
                </button>
              </div>
            )}
            <div className="bg-background dark:bg-muted h-full max-w-full! items-center overflow-y-scroll">
              <artifactDefinition.content
                content={
                  isCurrentVersion
                    ? activeDraft.content
                    : getDocumentContentById(currentVersionIndex)
                }
                currentVersionIndex={currentVersionIndex}
                getDocumentContentById={getDocumentContentById}
                isCurrentVersion={canEdit}
                isInline={false}
                isLoading={isDocumentsFetching && !artifact.content}
                key={artifact.documentId}
                metadata={metadata}
                mode={mode}
                onSaveContent={saveContent}
                setMetadata={setMetadata}
                status={artifact.status}
                suggestions={[]}
                title={visibleDraft.title}
              />

              <AnimatePresence>
                {isCurrentVersion && (
                  <Toolbar
                    artifactKind={artifact.kind}
                    isToolbarVisible={isToolbarVisible}
                    sendMessage={sendMessage}
                    setIsToolbarVisible={setIsToolbarVisible}
                    setMessages={setMessages}
                    status={status}
                    stop={stop}
                  />
                )}
              </AnimatePresence>
            </div>

            <AnimatePresence>
              {!isCurrentVersion && (
                <VersionFooter
                  canRestore={
                    !isReadonly &&
                    editState.status === "idle" &&
                    !isContentDirty &&
                    downloadVerified
                  }
                  currentVersionIndex={currentVersionIndex}
                  documents={documents}
                  handleVersionChange={handleVersionChange}
                />
              )}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export const Artifact = memo(PureArtifact, (prevProps, nextProps) => {
  if (
    prevProps.lang !== nextProps.lang ||
    prevProps.status !== nextProps.status
  ) {
    return false;
  }
  if (!equal(prevProps.votes, nextProps.votes)) {
    return false;
  }
  if (prevProps.input !== nextProps.input) {
    return false;
  }
  if (!equal(prevProps.messages, nextProps.messages.length)) {
    return false;
  }
  if (prevProps.selectedVisibilityType !== nextProps.selectedVisibilityType) {
    return false;
  }
  if (prevProps.agentMode !== nextProps.agentMode) {
    return false;
  }

  return true;
});
