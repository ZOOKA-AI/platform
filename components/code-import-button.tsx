"use client";

import { useSession } from "next-auth/react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  type CodeSource,
  confirmCodeDocument,
  messageWithCode,
} from "@/lib/chat/code-document";
import {
  CODE_FILE_ACCEPT,
  MAX_CODE_BYTES,
  prepareCodeImport,
  readCodeImport,
} from "@/lib/chat/code-import";
import type { ImportScope } from "@/lib/chat/code-scope";
import { MAX_CHAT_TEXT_LENGTH } from "@/lib/chat-input-limit";

interface Props {
  canSend: boolean;
  lang: "en" | "ar";
  organizationId: string;
  onSend: (text: string, scope: ImportScope) => void;
  prompt: string;
  target: RefObject<HTMLTextAreaElement | null>;
}
interface Item {
  id: string;
  source: CodeSource;
  state: "local" | "unconfirmed" | "saved";
}
const MAX_FILES = 4;

export function CodeImportButton(props: Props) {
  const { data } = useSession();
  const userId = data?.user?.id;
  return userId ? <CodePicker {...props} key={userId} userId={userId} /> : null;
}

function CodePicker({
  lang,
  canSend,
  onSend,
  organizationId,
  prompt,
  target,
  userId,
}: Props & { userId: string }) {
  const ar = lang === "ar";
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState(0);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const item = items[active];
  const message = item ? messageWithCode(prompt, item.source, index) : null;

  const select = useCallback((position: number) => {
    setActive(position);
    setIndex(0);
  }, []);

  useEffect(() => {
    const field = target.current;
    if (!field) {
      return;
    }
    // Long pasted text stays out of the shared composer draft until reviewed.
    const paste = (event: ClipboardEvent) => {
      const content = event.clipboardData?.getData("text/plain");
      if (
        !content ||
        content.length <= MAX_CHAT_TEXT_LENGTH ||
        event.defaultPrevented
      ) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(true);
      if (lock.current || items.length >= MAX_FILES) {
        toast.error(
          ar
            ? "انتظر أو أزل ملفًا ثم أعد اللصق."
            : "Wait or remove a file, then paste again."
        );
        return;
      }
      try {
        const source = prepareCodeImport("paste.txt", content);
        const existing = items.findIndex(
          (row) => row.source.content === content
        );
        if (existing >= 0) {
          select(existing);
          return;
        }
        setItems([
          ...items,
          { id: crypto.randomUUID(), source, state: "local" },
        ]);
        select(items.length);
      } catch {
        toast.error(
          ar
            ? "تعذّر الاستيراد. راجع الحجم والمحارف وأزل أي مفاتيح سرية."
            : "Check the size and text encoding and remove credentials before importing."
        );
      }
    };
    field.addEventListener("paste", paste, true);
    return () => field.removeEventListener("paste", paste, true);
  }, [ar, items, target, select]);

  async function addFiles(files: File[]) {
    if (lock.current || !files.length) {
      return;
    }
    if (files.length + items.length > MAX_FILES) {
      toast.error(ar ? "الحد أربعة ملفات." : "Choose up to four files.");
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      const sources = await Promise.all(files.map(readCodeImport));
      const next = [...items];
      for (const source of sources) {
        if (
          !next.some(
            (row) =>
              row.source.name === source.name &&
              row.source.content === source.content
          )
        ) {
          next.push({ id: crypto.randomUUID(), source, state: "local" });
        }
      }
      setItems(next);
      select(Math.min(items.length, next.length - 1));
    } catch {
      toast.error(
        ar
          ? "لم تُضف الملفات. اختر كودًا نصيًا بصيغة UTF-8 دون مفاتيح سرية."
          : "No files added. Choose UTF-8 source files without credentials."
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function save() {
    if (lock.current || !item || item.state === "saved") {
      return;
    }
    lock.current = true;
    setBusy(true);
    let confirmed = false;
    try {
      await confirmCodeDocument(
        { userId, organizationId },
        item.id,
        item.source,
        item.state === "unconfirmed"
      );
      confirmed = true;
    } catch {
      toast.error(
        ar
          ? "تعذر تأكيد الحفظ. تحقق من المستندات قبل المحاولة مجددًا."
          : "Save unconfirmed. Check your documents before trying again."
      );
    } finally {
      setItems((current) =>
        current.map((row) =>
          row.id === item.id
            ? { ...row, state: confirmed ? "saved" : "unconfirmed" }
            : row
        )
      );
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger asChild>
        <Button
          className="h-7 self-start px-2 text-xs"
          data-testid="code-import"
          type="button"
          variant="ghost"
        >
          {ar ? "ملفات الكود" : "Source files"}
          {items.length ? ` (${items.length})` : ""}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[90dvh] min-w-0 grid-cols-1 gap-3 overflow-y-auto"
        dir={ar ? "rtl" : "ltr"}
      >
        <DialogTitle>{ar ? "استيراد كود" : "Import source code"}</DialogTitle>
        <DialogDescription>
          {ar
            ? "اختر حتى أربعة ملفات أو الصق نصًا طويلًا في مربع المحادثة. يبقى الملف محليًا حتى تحفظه في مستنداتك الخاصة. أزل الأسرار قبل الاستيراد."
            : "Choose up to four files or paste long text in the chat box. Files stay local until you save them to your private documents. Remove secrets first."}
        </DialogDescription>
        <label className="grid min-w-0 gap-2 text-sm">
          {ar
            ? `ملفات نصية حتى ${MAX_CODE_BYTES / 1024} كيلوبايت للملف`
            : `Text files up to ${MAX_CODE_BYTES / 1024} KiB each`}
          <input
            accept={CODE_FILE_ACCEPT}
            className="max-w-full min-w-0"
            disabled={busy || items.length >= MAX_FILES}
            multiple
            onChange={(e) => {
              const files = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              addFiles(files);
            }}
            type="file"
          />
        </label>
        {item && (
          <>
            <select
              aria-label={ar ? "الملف" : "File"}
              className="bg-background min-w-0 rounded border p-2"
              disabled={busy}
              onChange={(e) => select(Number(e.target.value))}
              value={active}
            >
              {items.map(({ source, id }, position) => (
                <option key={id} value={position}>
                  {position + 1}. {source.name} ({source.bytes} B)
                </option>
              ))}
            </select>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {item.state === "saved" ? (
                <>
                  <a
                    className="underline"
                    href={`/workspace/documents?artifact=${item.id}`}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {ar ? "عرض المحفوظ" : "Open saved file"}
                  </a>
                  <a
                    className="underline"
                    href={`/api/document?id=${item.id}&download=1`}
                  >
                    {ar ? "تنزيل كنص" : "Download as text"}
                  </a>
                </>
              ) : (
                <Button disabled={busy} onClick={save} size="sm" type="button">
                  {item.state === "unconfirmed"
                    ? ar
                      ? "تحقق فقط"
                      : "Check again"
                    : ar
                      ? "حفظ الملف كاملًا"
                      : "Save entire file"}
                </Button>
              )}
              <Button
                disabled={busy}
                onClick={() => {
                  setItems(items.filter((row) => row.id !== item.id));
                  select(0);
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                {ar ? "إزالة من القائمة" : "Remove from picker"}
              </Button>
            </div>
            <label className="flex items-center gap-2 text-sm">
              {ar ? "معاينة الجزء" : "Preview part"}
              <select
                className="bg-background rounded border p-1"
                onChange={(e) => setIndex(Number(e.target.value))}
                value={index}
              >
                {Array.from(item.source.chunks.keys()).map((i) => (
                  <option key={i} value={i}>
                    {i + 1} / {item.source.chunks.length}
                  </option>
                ))}
              </select>
            </label>
            <pre
              className="bg-muted max-h-48 overflow-auto rounded p-2 text-xs"
              dir="ltr"
            >
              {item.source.chunks[index]}
            </pre>
            <p className="text-muted-foreground text-xs">
              {ar
                ? "الإرسال يضيف الجزء المعروض وسؤالك إلى سجل المحادثة وقد يستهلك رصيدًا. اكتب سؤالك في المحادثة العادية دون مرفقات."
                : "Sending puts the displayed part and your question in chat history and may use credits. Enter a question in regular chat without attachments."}
            </p>
            {prompt.trim() && (
              <p
                className="max-h-20 overflow-auto text-sm break-words"
                dir="auto"
              >
                {prompt}
              </p>
            )}
            {!message && (
              <p role="alert">
                {ar
                  ? "اختصر السؤال ليتسع الجزء كاملًا."
                  : "Shorten your question to fit the complete part."}
              </p>
            )}
            <Button
              disabled={busy || !canSend || !prompt.trim() || !message}
              onClick={() => {
                if (!canSend || busy || !message || !prompt.trim()) {
                  return;
                }
                setOpen(false);
                onSend(message, { userId, organizationId });
              }}
              type="button"
            >
              {ar
                ? "إرسال السؤال والجزء المعروض"
                : "Send question and selected part"}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
