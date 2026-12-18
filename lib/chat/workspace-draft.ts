import { MAX_CHAT_TEXT_LENGTH } from "@/lib/chat-input-limit";

const KEY = "zooka:workspace-draft";
const TTL = 5 * 60 * 1000;

interface Scope {
  userId: string;
  organizationId: string;
}

// Only an opaque, single-use reference is passed through the URL. Never hand a
// draft to a different account or workspace, even in the same browser tab.
export function prepareWorkspaceDraft(
  scope: Scope,
  text: string,
  task: boolean
) {
  const id = crypto.randomUUID();
  sessionStorage.setItem(
    KEY,
    JSON.stringify({ ...scope, id, text, at: Date.now() })
  );
  return `/?workspaceDraft=${id}${task ? "&mode=work" : ""}`;
}

export function takeWorkspaceDraft(scope: Scope, id: string): string | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (draft?.id !== id) {
      return null;
    }
    sessionStorage.removeItem(KEY);
    const age = Date.now() - draft.at;
    if (
      draft.userId === scope.userId &&
      draft.organizationId === scope.organizationId &&
      typeof draft.at === "number" &&
      age >= 0 &&
      age < TTL &&
      typeof draft.text === "string" &&
      draft.text.length <= MAX_CHAT_TEXT_LENGTH
    ) {
      return draft.text;
    }
  } catch {
    // A malformed or unavailable draft must never result in an automatic send.
  }
  return null;
}
