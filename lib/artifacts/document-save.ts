import type { Document } from "@/lib/db/schema";

export const DOCUMENT_SAVE_TIMEOUT_MS = 60_000;
export const DOCUMENT_READ_TIMEOUT_MS = 30_000;
export const DOCUMENT_TITLE_LIMIT = 200;

export type DocumentDraft = Pick<Document, "id" | "title" | "kind"> & {
  content: string;
};

export interface VerifiedDocumentSave {
  document: Document;
  versions: Document[];
}

type DocumentFetch = typeof fetch;

export function sameDocumentDraft(
  left: DocumentDraft,
  right: DocumentDraft
): boolean {
  return (
    left.id === right.id &&
    left.title === right.title &&
    left.kind === right.kind &&
    left.content === right.content
  );
}

export function draftFromDocument(document: Document): DocumentDraft {
  return {
    id: document.id,
    title: document.title,
    kind: document.kind,
    content: document.content ?? "",
  };
}

export function documentReadbackMatches(
  document: Document | undefined,
  expected: DocumentDraft
): document is Document {
  return Boolean(
    document &&
      document.createdAt &&
      Number.isFinite(new Date(document.createdAt).getTime()) &&
      sameDocumentDraft(draftFromDocument(document), expected)
  );
}

/**
 * A saved empty revision is meaningful only after this document had content.
 * An isolated title-only row is not evidence of completed generation. This is
 * content history, not authorship; explicit generation failures still apply.
 */
export function documentRevisionHasContentHistory(
  document: Document | null | undefined,
  versions: Document[]
): boolean {
  if (!document?.createdAt || typeof document.content !== "string") {
    return false;
  }
  const createdAt = new Date(document.createdAt).getTime();
  if (!Number.isFinite(createdAt)) {
    return false;
  }
  if (document.content.trim()) {
    return true;
  }
  return versions.some(
    (previous) =>
      previous.id === document.id &&
      previous.kind === document.kind &&
      Boolean(previous.createdAt) &&
      Boolean(previous.content?.trim()) &&
      new Date(previous.createdAt).getTime() < createdAt
  );
}

export async function readDocumentVersions(
  id: string,
  request: DocumentFetch = fetch
): Promise<Document[]> {
  const response = await request(`/api/document?id=${encodeURIComponent(id)}`, {
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(DOCUMENT_READ_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error("document_readback_failed");
  }
  const versions: unknown = await response.json();
  if (!Array.isArray(versions)) {
    throw new Error("document_readback_unverified");
  }
  return versions as Document[];
}

/** A timed-out response does not prove a rollback. Read once; never repeat the write. */
export async function saveDocumentRevision(
  draft: DocumentDraft,
  request: DocumentFetch = fetch
): Promise<VerifiedDocumentSave> {
  if (!draft.title.trim() || draft.title.length > DOCUMENT_TITLE_LIMIT) {
    throw new Error("document_title_required");
  }

  try {
    const acknowledgement = await request(
      `/api/document?id=${encodeURIComponent(draft.id)}`,
      {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(DOCUMENT_SAVE_TIMEOUT_MS),
        body: JSON.stringify({
          title: draft.title,
          content: draft.content,
          kind: draft.kind,
        }),
      }
    );
    // The GET below is the canonical acknowledgement; release this unused body.
    await acknowledgement.body?.cancel();
  } catch {
    // The write may already have committed. Only matching persisted data can
    // settle that ambiguity, including when the response body was never received.
  }

  const versions = await readDocumentVersions(draft.id, request);
  const document = versions.at(-1);
  if (!documentReadbackMatches(document, draft)) {
    throw new Error("document_save_not_verified");
  }
  return { document, versions };
}

export interface DocumentEditState {
  draft: DocumentDraft | null;
  saved: Document | null;
  status: "idle" | "dirty" | "saving" | "checking" | "unconfirmed" | "invalid";
}

/**
 * One document's local draft and serialized saves. An older acknowledgement
 * updates the saved baseline, never a newer draft. No timer or browser is needed
 * to exercise this contract.
 */
export function createDocumentEditSession(input: {
  id: string;
  save?: (draft: DocumentDraft) => Promise<VerifiedDocumentSave>;
  read?: (id: string) => Promise<Document[]>;
  onVerified?: (result: VerifiedDocumentSave) => void;
}) {
  let state: DocumentEditState = { draft: null, saved: null, status: "idle" };
  let inFlight: Promise<void> | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let saveRequested = false;
  let lastAttempt: DocumentDraft | null = null;
  const listeners = new Set<() => void>();

  const publish = (next: DocumentEditState) => {
    state = next;
    for (const listener of listeners) {
      listener();
    }
  };
  const dirty = () =>
    Boolean(
      state.draft &&
        (!state.saved ||
          !sameDocumentDraft(state.draft, draftFromDocument(state.saved)))
    );

  const verified = (result: VerifiedDocumentSave) => {
    const unchanged =
      state.draft && documentReadbackMatches(result.document, state.draft);
    publish({
      draft: unchanged ? draftFromDocument(result.document) : state.draft,
      saved: result.document,
      status: unchanged ? "idle" : "dirty",
    });
    input.onVerified?.(result);
  };

  const drain = async () => {
    while (saveRequested) {
      saveRequested = false;
      if (!state.draft || !dirty()) {
        return;
      }
      if (
        !state.draft.title.trim() ||
        state.draft.title.length > DOCUMENT_TITLE_LIMIT
      ) {
        publish({ ...state, status: "invalid" });
        return;
      }
      const attempt = { ...state.draft };
      lastAttempt = attempt;
      publish({ ...state, status: "saving" });
      try {
        const result = await (input.save ?? saveDocumentRevision)(attempt);
        if (!documentReadbackMatches(result.document, attempt)) {
          throw new Error("document_save_not_verified");
        }
        verified(result);
      } catch {
        saveRequested = false;
        publish({ ...state, status: "unconfirmed" });
        return;
      }
    }
  };

  const cancelScheduledSave = () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
  };
  const save = () => {
    cancelScheduledSave();
    saveRequested = true;
    if (inFlight) {
      return inFlight;
    }
    inFlight = drain().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate(document: Document) {
      if (
        document.id !== input.id ||
        inFlight ||
        dirty() ||
        state.status === "unconfirmed"
      ) {
        return;
      }
      if (state.saved === document) {
        return;
      }
      publish({
        draft: draftFromDocument(document),
        saved: document,
        status: "idle",
      });
    },
    edit(patch: Partial<Pick<DocumentDraft, "content" | "title">>) {
      if (!state.draft) {
        return;
      }
      const draft = { ...state.draft, ...patch };
      const pending =
        !state.saved ||
        !sameDocumentDraft(draft, draftFromDocument(state.saved));
      publish({
        ...state,
        draft,
        status: inFlight
          ? state.status
          : state.status === "unconfirmed"
            ? "unconfirmed"
            : pending
              ? "dirty"
              : "idle",
      });
    },
    save,
    cancelScheduledSave,
    scheduleSave(delayMs = 2000) {
      cancelScheduledSave();
      const attempt = () => {
        // An ambiguous write needs explicit reconciliation/retry. A keystroke
        // must not silently submit another write while the first may commit.
        if (state.status !== "unconfirmed") {
          save();
        }
      };
      if (delayMs > 0) {
        saveTimer = setTimeout(attempt, delayMs);
      } else {
        attempt();
      }
    },
    verify() {
      cancelScheduledSave();
      if (inFlight || !state.draft) {
        return inFlight ?? Promise.resolve();
      }
      const expected = state.draft;
      inFlight = (async () => {
        publish({ ...state, status: "checking" });
        try {
          const versions = await (input.read ?? readDocumentVersions)(input.id);
          const document = versions.at(-1);
          if (
            !document ||
            (!documentReadbackMatches(document, expected) &&
              !(lastAttempt && documentReadbackMatches(document, lastAttempt)))
          ) {
            throw new Error("document_save_not_verified");
          }
          verified({ document, versions });
          if (saveRequested) {
            await drain();
          }
        } catch {
          saveRequested = false;
          publish({ ...state, status: "unconfirmed" });
        }
      })().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}

/** Export exactly the chosen snapshot; metadata supplies the real filename. */
export function documentDownload(draft: DocumentDraft, verified: boolean) {
  const base =
    draft.title
      .normalize("NFKC")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "document";
  const extension =
    draft.kind === "sheet" ? "csv" : draft.kind === "text" ? "md" : "txt";
  return {
    filename: `${base}${verified ? "" : "-unverified-draft"}.${extension}`,
    blob: new Blob([draft.content], { type: "text/plain;charset=utf-8" }),
  };
}
