import { CornerDownLeft } from "lucide-react";
import {
  type ChangeEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useRef,
} from "react";

const starterText = {
  ar: "اسألني عن هدفي واقترح خطة",
  en: "Ask my goal and suggest a plan",
};

// Only a user action can turn the placeholder into a normal first chat turn.
export function useAgentStarter({
  enabled,
  lang,
  send,
}: {
  enabled: boolean;
  lang: "ar" | "en";
  send: (message: string) => void;
}) {
  const hintId = useId();
  const accepted = useRef(false);
  const skipInput = useRef(false);
  const text = starterText[lang];
  useEffect(() => {
    if (!enabled) {
      accepted.current = false;
      skipInput.current = false;
    }
  }, [enabled]);

  function accept() {
    if (!enabled || accepted.current) {
      return;
    }
    // The workspace browser dock covers the chat but can leave it focusable.
    if (
      typeof document !== "undefined" &&
      document.getElementById("agent-browser-panel")
    ) {
      return;
    }
    accepted.current = true;
    send(text);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    skipInput.current =
      event.defaultPrevented ||
      event.repeat ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229;
    if (
      enabled &&
      !skipInput.current &&
      event.currentTarget.value === "" &&
      (event.key === " " || event.key === "Enter")
    ) {
      event.preventDefault();
      accept();
    }
  }

  // Some software keyboards send only an input event. Never accept paste,
  // replacement text, composition or a modified key as a shortcut.
  function handleInput(event: ChangeEvent<HTMLTextAreaElement>) {
    const native = event.nativeEvent as InputEvent;
    const value = event.currentTarget.value;
    if (
      enabled &&
      !skipInput.current &&
      !native.isComposing &&
      ((native.inputType === "insertText" &&
        native.data === " " &&
        value === " ") ||
        (native.inputType === "insertLineBreak" && value === "\n"))
    ) {
      accept();
      return true;
    }
    return false;
  }

  const shortcuts = lang === "ar" ? "مسافة أو Enter" : "Space or Enter";
  const action = lang === "ar" ? "إرسال الاقتراح" : "Send suggestion";
  return {
    placeholder: enabled ? text : undefined,
    field: enabled
      ? {
          "aria-describedby": hintId,
          "aria-keyshortcuts": "Space Enter",
          onKeyDown,
          onKeyUp: () => {
            skipInput.current = false;
          },
          onBlur: () => {
            skipInput.current = false;
          },
        }
      : {},
    handleInput,
    hint: enabled ? (
      <button
        aria-label={`${action} — ${text} (${shortcuts})`}
        className="text-muted-foreground hover:bg-accent focus-visible:ring-ring inline-flex min-h-8 max-w-full flex-wrap items-center gap-1.5 rounded-lg px-2 text-xs focus-visible:ring-2"
        data-testid="agent-starter"
        id={hintId}
        onClick={accept}
        type="button"
      >
        <CornerDownLeft
          aria-hidden="true"
          className="size-3.5 rtl:scale-x-[-1]"
        />
        {action}
        <kbd className="rounded border px-1 font-sans">
          {lang === "ar" ? "مسافة" : "Space"}
        </kbd>
        {lang === "ar" ? "أو" : "or"}
        <kbd className="rounded border px-1 font-sans">Enter</kbd>
      </button>
    ) : null,
  };
}
